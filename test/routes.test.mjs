import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { callRoute, mockWebServer, openTestDb, planMarkdown, tempDir } from './lib/harness.mjs'
import { registerRoutes } from '../lib/src/routes.js'
import { createLiveView } from '../lib/src/live.js'
import { createStreamHub } from '../lib/src/stream.js'
import { createConfigReader } from '../lib/src/config.js'
import { importPlans, scanPlans } from '../lib/src/plan-scan.js'
import { createTask, getTask } from '../lib/src/ledger.js'
import { archiveSweep, restoreCard } from '../lib/src/archive.js'
import { createWaiterBus } from '../lib/src/waiter.js'
import { propose } from '../lib/src/proposals.js'

async function buildBoard() {
  const env = await openTestDb()
  const workspace = tempDir('utb-routes-')
  const root = path.join(workspace, '.agents', 'plans', 'alpha')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'tasks.md'), planMarkdown({ total: 3, done: 1 }), 'utf8')
  fs.writeFileSync(path.join(root, 'spec.md'), '# Spec: Alpha\n', 'utf8')
  const configReader = createConfigReader({ dbPath: env.dbPath, scanOnOpen: false })
  const live = createLiveView({ db: env.db, configReader })
  const hub = createStreamHub({ getSnapshot: () => live.state({ includeEvents: false }), throttleMs: 100, maxClients: 1 })
  const lastScan = { value: null }
  /* /state 组装前会刷新一次等待题：测试用可变队列驱动，不碰宿主投影。 */
  const askRows = { value: [] }
  const services = {
    db: () => env.db,
    live: () => live,
    stream: () => hub,
    capability: () => ({ sqlite: { ok: true }, anchor: { ok: false, mode: 'absent' } }),
    viewRev: () => live.viewRev,
    anchorMode: () => 'absent',
    listPlans: () => scanPlans(workspace),
    lastScan: () => lastScan.value,
    listSessions: async () => ({ mode: 'absent', sessions: [] }),
    liveSessions: () => live.sessionSummary('absent'),
    scan: () => {
      const summary = importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
      lastScan.value = summary
      live.bump()
      hub.broadcast()
      return summary
    },
    archiveNow: () => archiveSweep({ db: env.db, windowDays: 30 }),
    restore: (id) => {
      const task = live.snapshot().tasks.find(item => item.id === id || item.code === id)
      if (!task) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
      if (!Number(task.archivedAt || 0)) return { ok: false, error: { code: 'NOT_ARCHIVED', message: '该卡未归档' } }
      const result = restoreCard({ db: env.db, task })
      if (!result.ok) return { ok: false, error: { code: result.reason, message: result.reason } }
      return { ok: true, task: getTask(env.db, id) }
    },
    ask: () => {
      live.setAsks(askRows.value, { mode: 'service', source: 'projections' })
      return { ok: true, mode: 'service', source: 'projections', rows: askRows.value }
    },
    lastArchive: () => null,
    localeDir: fileURLToPath(new URL('../locale/', import.meta.url)),
  }
  const webServer = mockWebServer()
  const dispose = registerRoutes({ webServer, services, log: () => {} })
  return {
    env,
    workspace,
    live,
    hub,
    setAsks: (rows) => { askRows.value = rows },
    webServer,
    dispose,
    cleanup() {
      dispose()
      hub.dispose()
      env.cleanup()
      fs.rmSync(workspace, { recursive: true, force: true })
    },
  }
}

test('/state 返回看板状态与能力位', async () => {
  const board = await buildBoard()
  try {
    const response = await callRoute(board.webServer, '/union-taskboard/state')
    assert.equal(response.status, 200)
    const body = response.json()
    assert.equal(body.ok, true)
    assert.ok(Array.isArray(body.tasks))
    assert.equal(body.capability.sqlite.ok, true)
    assert.equal(body.capability.anchor.mode, 'absent')
    assert.equal(body.viewRev >= 1, true)
  } finally {
    board.cleanup()
  }
})

test('/state 非法 cursor 返回 400，非 GET 返回 405', async () => {
  const board = await buildBoard()
  try {
    const bad = await callRoute(board.webServer, '/union-taskboard/state?cursor=abc')
    assert.equal(bad.status, 400)
    assert.equal(bad.json().error.code, 'INVALID_PARAM')

    const wrongMethod = await callRoute(board.webServer, '/union-taskboard/state', { method: 'POST' })
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.allow, 'GET')
  } finally {
    board.cleanup()
  }
})

test('未注册的路径返回 404（不吞错）', async () => {
  const board = await buildBoard()
  try {
    const missing = await callRoute(board.webServer, '/union-taskboard/nope')
    assert.equal(missing.status, 404)
  } finally {
    board.cleanup()
  }
})

test('/events 按 cursor 增量读，非法参数 400', async () => {
  const board = await buildBoard()
  try {
    createTask(board.env.db, { title: '事件卡', actor: 'test' })
    const response = await callRoute(board.webServer, '/union-taskboard/events?since=0&limit=10')
    assert.equal(response.status, 200)
    const body = response.json()
    assert.equal(body.ok, true)
    assert.equal(body.events.length, 1)
    assert.equal(body.cursor, 1)

    const invalid = await callRoute(board.webServer, '/union-taskboard/events?since=-1')
    assert.equal(invalid.status, 400)
  } finally {
    board.cleanup()
  }
})

test('/plans 列出计划目录，/sessions 报告锚点模式', async () => {
  const board = await buildBoard()
  try {
    const plans = await callRoute(board.webServer, '/union-taskboard/plans')
    assert.equal(plans.status, 200)
    assert.equal(plans.json().plans.length, 1)
    assert.equal(plans.json().plans[0].slug, 'alpha')

    const sessions = await callRoute(board.webServer, '/union-taskboard/sessions')
    assert.equal(sessions.status, 200)
    assert.equal(sessions.json().mode, 'absent')
  } finally {
    board.cleanup()
  }
})

test('/locale 返回语言包，未知语言 400', async () => {
  const board = await buildBoard()
  try {
    const zh = await callRoute(board.webServer, '/union-taskboard/locale?lang=zh')
    assert.equal(zh.status, 200)
    assert.equal(zh.json().dict['page.title'], '大任务板')

    const en = await callRoute(board.webServer, '/union-taskboard/locale?lang=en')
    assert.equal(en.json().dict['page.title'], 'Task board')

    const bad = await callRoute(board.webServer, '/union-taskboard/locale?lang=xx')
    assert.equal(bad.status, 400)
  } finally {
    board.cleanup()
  }
})

test('POST /scan 导入计划卡并递增 viewRev；GET 405', async () => {
  const board = await buildBoard()
  try {
    const before = board.live.viewRev
    const scan = await callRoute(board.webServer, '/union-taskboard/scan', { method: 'POST' })
    assert.equal(scan.status, 200)
    const body = scan.json()
    assert.equal(body.ok, true)
    assert.equal(body.summary.created.length, 1)
    assert.ok(board.live.viewRev > before)

    const state = await callRoute(board.webServer, '/union-taskboard/state')
    assert.equal(state.json().tasks.length, 1)
    assert.equal(state.json().tasks[0].stage, 'plan')
    assert.equal(state.json().tasks[0].plan.tasksTotal, 3)
    assert.equal(state.json().tasks[0].plan.tasksDone, 1)

    const wrongMethod = await callRoute(board.webServer, '/union-taskboard/scan')
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.allow, 'POST')
  } finally {
    board.cleanup()
  }
})

test('/stream 首帧即快照，超限返回 503', async () => {
  const board = await buildBoard()
  try {
    const first = await callRoute(board.webServer, '/union-taskboard/stream')
    assert.equal(first.status, 200)
    assert.match(first.headers['content-type'], /text\/event-stream/)
    assert.match(first.text, /event: snapshot/)
    assert.match(first.text, /"ok":true/)

    const second = await callRoute(board.webServer, '/union-taskboard/stream')
    assert.equal(second.status, 503)
    assert.equal(second.json().error.code, 'SSE_LIMIT')

    const wrongMethod = await callRoute(board.webServer, '/union-taskboard/stream', { method: 'POST' })
    assert.equal(wrongMethod.status, 405)
  } finally {
    board.cleanup()
  }
})

test('dispose 后路由全部消失', async () => {
  const board = await buildBoard()
  try {
    assert.equal(board.webServer.routes.size, 10)
    board.dispose()
    assert.equal(board.webServer.routes.size, 0)
  } finally {
    board.cleanup()
  }
})

test('写路由：POST /task 建卡 200；门槛拒绝 409 带 missing 且卡不变', async () => {
  const board = await buildBoard()
  try {
    const created = await callRoute(board.webServer, '/union-taskboard/task', {
      method: 'POST',
      body: { action: 'create', title: '路由建的卡' },
    })
    assert.equal(created.status, 200)
    const createdBody = created.json()
    assert.equal(createdBody.ok, true)
    assert.equal(createdBody.task.stage, 'requirements')
    assert.equal(createdBody.viewRev, board.live.viewRev)

    /* 需求区是出生区，所以第一道真正的门槛是「要求进计划区」。 */
    const rejected = await callRoute(board.webServer, '/union-taskboard/task', {
      method: 'POST',
      body: { action: 'stage', id: createdBody.task.id, to: 'plan' },
    })
    assert.equal(rejected.status, 409)
    const rejectedBody = rejected.json()
    assert.equal(rejectedBody.ok, false)
    assert.ok(rejectedBody.missing.some(item => item.field === 'objective'), '409 必须带 missing')

    const stale = await callRoute(board.webServer, '/union-taskboard/task', {
      method: 'POST',
      body: { action: 'update', id: createdBody.task.id, expectedRevision: createdBody.task.revision - 1, title: '过期修订' },
    })
    assert.equal(stale.status, 409)
    const staleBody = stale.json()
    assert.equal(staleBody.error.code, 'CONFLICT')
    assert.equal(staleBody.missing[0].field, 'CONFLICT', '无 missing[] 的冲突也必须给出可读原因')
    assert.ok(String(staleBody.missing[0].why).includes('revision'), '冲突消息必须点名 revision')

    const state = await callRoute(board.webServer, '/union-taskboard/state')
    const card = state.json().tasks.find(task => task.id === createdBody.task.id)
    assert.equal(card.stage, 'requirements', '被拒的迁移不得改列')

    const invalid = await callRoute(board.webServer, '/union-taskboard/task', {
      method: 'POST',
      body: { action: 'explode' },
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.json().error.code, 'INVALID_ACTION')

    const wrongMethod = await callRoute(board.webServer, '/union-taskboard/task', { method: 'GET' })
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.allow, 'POST')
  } finally {
    board.cleanup()
  }
})

test('POST /task 从真实事件流读 body 时保留 req 的 this（不再抛 _events）', async () => {
  const board = await buildBoard()
  try {
    const entry = board.webServer.routes.get('/union-taskboard/task')
    assert.ok(entry, '写路由应已注册')
    const chunks = []
    let status = 0
    let headers = {}
    const res = {
      headersSent: false,
      writeHead(code, values) {
        status = code
        headers = values || {}
        res.headersSent = true
      },
      write(chunk) { chunks.push(String(chunk)); return true },
      end(chunk) { if (chunk !== undefined) chunks.push(String(chunk)) },
    }
    /* Node 的 EventEmitter.on 需要 this；把方法摘下来再调用会读 undefined._events。 */
    const req = {
      method: 'POST',
      url: '/union-taskboard/task',
      _events: null,
      on(event, listener) {
        if (!this._events) this._events = {}
        if (!this._events[event]) this._events[event] = []
        this._events[event].push(listener)
        if (event === 'end') {
          queueMicrotask(() => {
            const payload = Buffer.from(JSON.stringify({ action: 'create', title: '流式请求体建卡' }))
            for (const fn of this._events.data || []) fn(payload)
            for (const fn of this._events.end || []) fn()
          })
        }
        return this
      },
    }
    entry.handler(req, res)
    await new Promise(resolve => setTimeout(resolve, 50))
    const body = JSON.parse(chunks.join('') || '{}')
    assert.equal(status, 200, '真实请求流必须能读 body 并建卡')
    assert.equal(body.ok, true)
    assert.equal(body.task.title, '流式请求体建卡')
    assert.equal(headers['content-type'], 'application/json; charset=utf-8')
  } finally {
    board.cleanup()
  }
})

test('重连补差：/state?cursor=N 只回 N 之后的事件，且卡上带会话子进度', async () => {
  const board = await buildBoard()
  try {
    const first = createTask(board.env.db, { title: '卡一', actor: 'user' })
    const second = createTask(board.env.db, { title: '卡二', stage: 'execution', actor: 'user' })
    const { addBinding } = await import('../lib/src/ledger.js')
    addBinding(board.env.db, { taskId: second.task.id, sessionId: 's1', sessionTitle: '会话一', boundBy: 'user' })
    board.live.setAnchors({ s1: { board: { summary: { percent: 55, done: 1, total: 2, inFlight: 1 } }, time: { staleMin: 3, etaMin: 4 } } })
    board.live.bump()

    const all = (await callRoute(board.webServer, '/union-taskboard/state?cursor=0')).json()
    assert.equal(all.events.length >= 3, true)
    const cursor = all.events[0].cursor
    const diff = (await callRoute(board.webServer, '/union-taskboard/state?cursor=' + cursor)).json()
    assert.equal(diff.events.some(event => event.cursor <= cursor), false, '不得重发 cursor 之前的事件')
    assert.equal(diff.events.length, all.events.length - 1, '增量必须不重不漏')

    const card = diff.tasks.find(task => task.id === second.task.id)
    assert.equal(card.sessions.length, 1)
    assert.equal(card.sessionPercent, 55)
    assert.equal(card.worstStaleMin, 3)
    assert.equal(diff.sessions.mode, 'absent')
    assert.equal(diff.sessions.sessions[0].sessionId, 's1')
    const unchanged = diff.tasks.find(task => task.id === first.task.id)
    assert.deepEqual(unchanged.sessions, [], '未绑定卡不得凭空出现子进度')
  } finally {
    board.cleanup()
  }
})

test('POST /archive：超窗完成卡进 .archive，/state 里带 archived 标记与上一次扫描记录', async () => {
  const board = await buildBoard()
  try {
    const created = createTask(board.env.db, {
      title: '老的完成卡',
      objective: '目标文字足够八个字',
      acceptance: '验收',
      stage: 'done',
      source: 'manual',
      actor: 'human',
    })
    assert.equal(created.ok, true)
    board.env.db.prepare('UPDATE big_task SET done_at = ? WHERE id = ?')
      .run(Date.now() - 40 * 86_400_000, created.task.id)

    const response = await callRoute(board.webServer, '/union-taskboard/archive', { method: 'POST', body: { op: 'run' } })
    assert.equal(response.status, 200)
    const body = response.json()
    assert.equal(body.ok, true)
    assert.equal(body.summary.archived.length, 1)
    assert.equal(body.summary.archived[0].id, created.task.id)

    const state = await callRoute(board.webServer, '/union-taskboard/state')
    const card = state.json().tasks.find(item => item.id === created.task.id)
    assert.equal(card.archived, true, '归档后投影必须带 archived 标记，否则客户端无法折叠')
    assert.ok(card.archivedAt > 0)

    const wrongMethod = await callRoute(board.webServer, '/union-taskboard/archive')
    assert.equal(wrongMethod.status, 405)
  } finally {
    board.cleanup()
  }
})

test('POST /archive op=restore：未归档的卡 400 NOT_ARCHIVED；不存在的卡 404', async () => {
  const board = await buildBoard()
  try {
    const created = createTask(board.env.db, {
      title: '普通卡',
      objective: '目标文字足够八个字',
      acceptance: '验收',
      stage: 'concept',
      source: 'manual',
      actor: 'human',
    })
    const notArchived = await callRoute(board.webServer, '/union-taskboard/archive', { method: 'POST', body: { op: 'restore', id: created.task.id } })
    assert.equal(notArchived.status, 400)
    assert.equal(notArchived.json().error.code, 'NOT_ARCHIVED')

    const missing = await callRoute(board.webServer, '/union-taskboard/archive', { method: 'POST', body: { op: 'restore', id: 'utk_missing' } })
    assert.equal(missing.status, 404)
    assert.equal(missing.json().error.code, 'NOT_FOUND')
  } finally {
    board.cleanup()
  }
})

test('/state 组装前刷新等待题：asks 与会话行同源，清空即归零', async () => {
  const board = await buildBoard()
  try {
    board.setAsks([{ sessionId: 'sess-wait', kind: 'open', count: 2, question: '选哪个？', callId: 'c1' }])
    const response = await callRoute(board.webServer, '/union-taskboard/state')
    assert.equal(response.status, 200)
    const body = response.json()
    assert.equal(body.asks.mode, 'service')
    assert.equal(body.asks.count, 1)
    assert.equal(body.asks.questions, 2)
    assert.deepEqual(body.asks.sessions.map(row => row.sessionId), ['sess-wait'])
    assert.equal(body.asks.sessions[0].question, '选哪个？')

    board.setAsks([])
    const cleared = (await callRoute(board.webServer, '/union-taskboard/state')).json()
    assert.equal(cleared.asks.count, 0, '/state 每一次都要按当前读数下发，不许留上一次的')
  } finally {
    board.cleanup()
  }
})
