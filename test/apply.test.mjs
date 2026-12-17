import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { callRoute, clearAnchorEnv, mockHost, planMarkdown, tempDir } from './lib/harness.mjs'

clearAnchorEnv()
const entry = await import('../lib/index.js')

test('入口导出 name / inject / Config / apply', () => {
  assert.equal(entry.name, 'dsh-union-taskboard')
  assert.deepEqual(entry.inject, ['tools', 'webServer', 'agents'])
  assert.equal(typeof entry.apply, 'function')
  assert.ok(entry.Config, '缺少设置卡指南针 Config')
})

test('apply 注册 10 条路由 + 6 个工具，scanOnOpen 导入计划卡，dispose 后清空', async () => {
  const dataDir = tempDir('utb-apply-')
  const workspace = tempDir('utb-ws-')
  try {
    const planRoot = path.join(workspace, '.agents', 'plans', 'alpha')
    fs.mkdirSync(planRoot, { recursive: true })
    fs.writeFileSync(path.join(planRoot, 'tasks.md'), planMarkdown({ total: 2, done: 1 }), 'utf8')
    fs.writeFileSync(path.join(planRoot, 'spec.md'), '# Spec: Alpha 规格\n', 'utf8')

    const host = mockHost({ agents: [{ session: { header: { cwd: workspace } } }] })
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: true })

    assert.equal(host.webServer.routes.size, 10)
    const registeredNames = host.tools.registered.map(tool => tool.definition.name).sort()
    assert.deepEqual(registeredNames, ['union_taskboard_create', 'union_taskboard_get', 'union_taskboard_link', 'union_taskboard_list', 'union_taskboard_update', 'union_taskboard_watch'])

    // The manifest's declared tool list must equal what actually registers,
    // otherwise the plugin page advertises tools the model cannot call.
    const manifest = JSON.parse(fs.readFileSync(new URL('../dsh.plugin.json', import.meta.url), 'utf8'))
    assert.deepEqual([...manifest.contributes.tools].sort(), registeredNames)
    assert.equal(manifest.id, 'dsh-external/dsh-union-taskboard')

    const state = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(state.status, 200)
    const body = state.json()
    assert.equal(body.tasks.length, 1)
    assert.equal(body.tasks[0].stage, 'plan')
    assert.equal(body.tasks[0].plan.tasksDone, 1)
    assert.equal(body.tasks[0].plan.tasksTotal, 2)
    assert.equal(body.plans.plans, 1)
    assert.equal(body.capability.sqlite.ok, true)
    assert.equal(body.capability.anchor.mode, 'absent', '测试进程不继承宿主 DSH_WEB_URL：锚点探针不应打真机')

    const listTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_list')
    const listed = await listTool.definition.execute({ stage: 'plan' })
    assert.equal(listed.ok, true)
    assert.equal(listed.tasks.length, 1)
    assert.equal(listed.tasks[0].code, 'UT-1')

    const getTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_get')
    const fetched = await getTool.definition.execute({ id: 'UT-1' })
    assert.equal(fetched.ok, true)
    assert.equal(fetched.task.title, 'Alpha 规格')
    assert.deepEqual(fetched.task.bindings, [])

    host.disposeAll()
    assert.equal(host.webServer.routes.size, 0)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('SQLite 打不开时降级：路由 503、工具返回 SQLITE_UNAVAILABLE', async () => {
  const host = mockHost({ agents: [] })
  const holder = tempDir('utb-bogus-')
  // A regular file where the parent directory should be: openDb() must fail and
  // the board must degrade instead of throwing out of apply().
  const blocker = path.join(holder, 'blocker')
  fs.writeFileSync(blocker, 'not-a-directory')
  const bogusPath = path.join(blocker, 'board.sqlite')
  try {
    await entry.apply(host.ctx, { dbPath: bogusPath, scanOnOpen: false })
    const state = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(state.status, 503)
    assert.equal(state.json().error.code, 'SQLITE_UNAVAILABLE')
    const listTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_list')
    const listed = await listTool.definition.execute({})
    assert.equal(listed.ok, false)
    assert.equal(listed.error.code, 'SQLITE_UNAVAILABLE')
  } finally {
    host.disposeAll()
    fs.rmSync(holder, { recursive: true, force: true })
  }
})

test('工具的 when 谓词：子代理只见 list/get，谓词异常时 fail-open', async () => {
  const { toolWhen } = await import('../lib/src/tools.js')
  const subagent = { agent: { session: { header: { origin: 'subagent' } } } }
  assert.equal(toolWhen('list')(subagent), true)
  assert.equal(toolWhen('get')(subagent), true)
  assert.equal(toolWhen('create')(subagent), false)
  const hostile = { get agent() { throw new Error('boom') } }
  assert.equal(toolWhen('create')(hostile), true)
})

// --- anchor re-probe (0.7.0): the service may load after this plugin ---------

/** In-process stand-in for progress-union's `progressAnchor` service. */
function fakeAnchorService() {
  const anchors = new Map()
  return {
    calls: { get: 0, list: 0, subscribe: 0 },
    get(sessionId) {
      this.calls.get += 1
      return anchors.get(String(sessionId)) ?? null
    },
    list() {
      this.calls.list += 1
      return [...anchors.entries()].map(([sessionId, anchor]) => ({ sessionId, anchor }))
    },
    subscribe() {
      this.calls.subscribe += 1
      return () => {}
    },
    put(sessionId, anchor) {
      anchors.set(String(sessionId), anchor)
    },
  }
}

test('/sessions 每条会话带解析出的标题，服务缺席时标题为空串且字段不缺失', async () => {
  const restoreEnv = clearAnchorEnv()
  const dataDir = tempDir('utb-sessions-title-')
  const anchor = fakeAnchorService()
  anchor.put('s1', { board: { summary: { percent: 50, done: 1, total: 2 } }, time: { staleMin: 1 } })
  anchor.put('s2', { board: { summary: { percent: 0, done: 0, total: 1 } }, time: { staleMin: 0 } })
  const host = mockHost({ agents: [], anchor })
  const baseGet = host.ctx.get.bind(host.ctx)
  const liveSession = { id: 's1' }
  host.ctx.get = (name) => {
    if (name === 'sessions') return { get: id => (id === 's1' ? liveSession : undefined) }
    if (name === 'sessionProjections') return {
      snapshot: session => (session === liveSession ? { values: { title: '标题会话' } } : { values: {} }),
      getProjectionsFromCache: () => ({ values: {} }),
    }
    return baseGet(name)
  }
  try {
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false })
    const response = await callRoute(host.webServer, '/union-taskboard/sessions')
    assert.equal(response.status, 200)
    const body = response.json()
    assert.equal(body.mode, 'service')
    const rows = body.sessions
    const titled = rows.find(row => row.sessionId === 's1')
    const untitled = rows.find(row => row.sessionId === 's2')
    assert.equal(titled.title, '标题会话')
    assert.equal(untitled.title, '')
    assert.deepEqual(Object.keys(titled).sort(), ['done', 'percent', 'sessionId', 'staleMin', 'title', 'total'])
    assert.equal(titled.percent, 50)
    assert.equal(titled.done, 1)
    assert.equal(titled.total, 2)
    assert.equal(titled.staleMin, 1)
  } finally {
    host.disposeAll()
    restoreEnv()
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('锚点晚加载：重探后 /state 的 capability 与 sessions 同步为 service', async () => {
  const restoreEnv = clearAnchorEnv()
  const dataDir = tempDir('utb-reprobe-')
  const host = mockHost({ agents: [] })
  try {
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false })

    const first = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(first.status, 200)
    assert.equal(first.json().capability.anchor.mode, 'absent')
    assert.equal(first.json().sessions.mode, 'absent')

    // progress-union finishes loading after the board: same ctx, new service.
    const service = fakeAnchorService()
    service.put('s1', { board: { summary: { percent: 40, done: 2, total: 5 } }, time: { staleMin: 1 } })
    host.setAnchor(service)

    const second = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(second.status, 200)
    assert.equal(second.json().capability.anchor.mode, 'service')
    assert.equal(second.json().sessions.mode, 'service')
    // The census must also pick up the late service: it holds its own client
    // reference, so a missed swap leaves the header strip permanently empty.
    assert.ok(
      second.json().sessions.sessions.some(row => row.sessionId === 's1'),
      '重探后普查面必须看到晚加载服务的会话：' + JSON.stringify(second.json().sessions),
    )
  } finally {
    host.disposeAll()
    restoreEnv()
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('已 service 时 /state 不重探：getOrigin 零新增调用', async () => {
  const restoreEnv = clearAnchorEnv()
  const dataDir = tempDir('utb-noreprobe-')
  const host = mockHost({ agents: [], anchor: fakeAnchorService() })
  try {
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false })
    const before = host.webServer.stats.originCalls
    const state = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(state.json().capability.anchor.mode, 'service')
    assert.equal(host.webServer.stats.originCalls, before)
  } finally {
    host.disposeAll()
    restoreEnv()
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('重探 in-flight 去重：并发 /state 只探一次', async () => {
  const restoreEnv = clearAnchorEnv()
  const dataDir = tempDir('utb-dedupe-')
  const host = mockHost({ agents: [] })
  try {
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false })
    const before = host.webServer.stats.originCalls
    await Promise.all([
      callRoute(host.webServer, '/union-taskboard/state'),
      callRoute(host.webServer, '/union-taskboard/state'),
    ])
    const probes = host.webServer.stats.originCalls - before
    assert.equal(probes, 1, 'two concurrent reads must share one in-flight probe, got ' + probes)
  } finally {
    host.disposeAll()
    restoreEnv()
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('anchorBaseUrl：显式 env > DSH_WEB_URL > DSH_WEB_PORT > getOrigin > 空串', () => {
  const restoreEnv = clearAnchorEnv()
  const ctx = { webServer: { getOrigin: () => 'http://127.0.0.1:7549' } }
  try {
    assert.equal(entry.anchorBaseUrl(ctx), 'http://127.0.0.1:7549')
    process.env.DSH_WEB_PORT = '7777'
    assert.equal(entry.anchorBaseUrl(ctx), 'http://127.0.0.1:7777')
    process.env.DSH_WEB_URL = 'http://127.0.0.1:9999'
    assert.equal(entry.anchorBaseUrl(ctx), 'http://127.0.0.1:9999')
    process.env.DSH_UNION_TASKBOARD_ANCHOR_BASE = 'http://127.0.0.1:8888'
    assert.equal(entry.anchorBaseUrl(ctx), 'http://127.0.0.1:8888')

    delete process.env.DSH_UNION_TASKBOARD_ANCHOR_BASE
    delete process.env.DSH_WEB_URL
    delete process.env.DSH_WEB_PORT
    assert.equal(entry.anchorBaseUrl({}), '')
    assert.equal(entry.anchorBaseUrl(null), '')
    const hostile = { get webServer() { throw new Error('boom') } }
    assert.equal(entry.anchorBaseUrl(hostile), '')
  } finally {
    restoreEnv()
  }
})

test('SSE 首帧快照必须带 sessions：否则客户端每次收到帧都会清掉运行中会话条', async () => {
  const restoreEnv = clearAnchorEnv()
  const dataDir = tempDir('utb-sse-sessions-')
  const service = fakeAnchorService()
  service.put('live-session', { board: { summary: { percent: 33, done: 1, total: 3 } }, time: { staleMin: 0 } })
  const host = mockHost({ agents: [], anchor: service })
  try {
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false })
    const response = await callRoute(host.webServer, '/union-taskboard/stream')
    assert.equal(response.status, 200)
    const frame = String(response.text || '')
    const line = frame.split('\n').find(row => row.startsWith('data: '))
    assert.ok(line, '首帧缺少 data 行：' + frame.slice(0, 200))
    const payload = JSON.parse(line.slice('data: '.length))
    assert.ok(payload.sessions, 'SSE 快照缺 sessions，客户端会把运行中会话条清空')
    assert.equal(payload.sessions.mode, 'service')
    assert.ok(
      (payload.sessions.sessions || []).some(row => row.sessionId === 'live-session'),
      'SSE 快照的 sessions 少了锚点会话：' + JSON.stringify(payload.sessions),
    )
  } finally {
    host.disposeAll()
    restoreEnv()
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

test('/state 的等待题：无投影服务诚实降级 absent，有投影即读并如实上报来源', async () => {
  const dataDir = tempDir('utb-ask-')
  try {
    const bare = mockHost({ agents: [] })
    await entry.apply(bare.ctx, { dbPath: path.join(dataDir, 'bare.sqlite'), scanOnOpen: false })
    const degraded = (await callRoute(bare.webServer, '/union-taskboard/state')).json()
    assert.equal(degraded.asks.mode, 'absent', '没有会话投影就是 absent，不是假绿')
    assert.equal(degraded.asks.count, 0)
    assert.deepEqual(degraded.capability.ask, { ok: false, mode: 'absent', source: 'absent' })
    bare.disposeAll()

    const wired = mockHost({ agents: [], projections: { snapshot: () => ({ values: {} }) } })
    await entry.apply(wired.ctx, { dbPath: path.join(dataDir, 'wired.sqlite'), scanOnOpen: false })
    const body = (await callRoute(wired.webServer, '/union-taskboard/state')).json()
    assert.equal(body.asks.mode, 'service', '有投影就该真读')
    assert.equal(body.capability.ask.ok, true)
    assert.equal(body.capability.ask.source, 'projections', '来源如实上报')
    wired.disposeAll()
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
