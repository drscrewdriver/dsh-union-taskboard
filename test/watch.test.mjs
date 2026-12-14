import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { addBinding, bindingsByTask, createTask, listTasks, removeBinding } from '../lib/src/ledger.js'
import { classifySession, createExecutionWatch } from '../lib/src/watch.js'
import { openTestDb } from './lib/harness.mjs'

const anchorWith = ({ staleMin = 0, done = 0, total = 0, percent = 0 } = {}) => ({
  board: { enabled: true, summary: { percent, done, total, inFlight: 0 } },
  time: { staleMin, etaMin: 3, steps: 1 },
})

test('会话活性四态边界：4.9→running、5.0→stale、29.9→stale、30.0→offline', () => {
  assert.equal(classifySession(anchorWith({ staleMin: 4.9 })), 'running')
  assert.equal(classifySession(anchorWith({ staleMin: 5 })), 'stale')
  assert.equal(classifySession(anchorWith({ staleMin: 29.9 })), 'stale')
  assert.equal(classifySession(anchorWith({ staleMin: 30 })), 'offline')
  assert.equal(classifySession(null), 'offline')
  assert.equal(classifySession(undefined), 'offline')
})

test('完成态优先于 stale：done===total>0 且 staleMin>=5 → finished', () => {
  assert.equal(classifySession(anchorWith({ staleMin: 5, done: 3, total: 3 })), 'finished')
  assert.equal(classifySession(anchorWith({ staleMin: 20, done: 3, total: 3 })), 'finished')
  assert.equal(classifySession(anchorWith({ staleMin: 4.9, done: 3, total: 3 })), 'running')
  assert.equal(classifySession(anchorWith({ staleMin: 30, done: 3, total: 3 })), 'offline')
  assert.equal(classifySession(anchorWith({ staleMin: 20, done: 2, total: 3 })), 'stale')
  assert.equal(classifySession(anchorWith({ staleMin: 20, done: 0, total: 0 })), 'stale')
})

test('纳入 = 执行区 × 有绑定；挪出执行区或解绑即退出目标集', async () => {
  const env = await openTestDb()
  try {
    const execution = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    const concept = createTask(env.db, { title: '概念卡', actor: 'user' })
    addBinding(env.db, { taskId: execution.task.id, sessionId: 's1', boundBy: 'user' })
    addBinding(env.db, { taskId: concept.task.id, sessionId: 's2', boundBy: 'user' })

    const provider = () => {
      const map = bindingsByTask(env.db)
      return listTasks(env.db, { limit: 50 }).map(task => ({ ...task, bindings: map.get(task.id) ?? [] }))
    }
    const watch = createExecutionWatch({ tasksProvider: provider, anchors: new Map([['s1', anchorWith({ staleMin: 1 })], ['s2', anchorWith({ staleMin: 1 })]]) })
    const targets = watch.targets()
    assert.deepEqual(targets, [{ taskId: execution.task.id, sessionId: 's1' }], '概念区有绑定也不得纳入')
    const rows = watch.sync()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'running')

    removeBinding(env.db, { taskId: execution.task.id, sessionId: 's1', actor: 'user' })
    assert.deepEqual(watch.targets(), [], '解绑后必须退出目标集')
    assert.equal(watch.sync().length, 0)
    watch.dispose()
  } finally {
    env.cleanup()
  }
})

test('sync() 只同步不决策：写前写后账本行集逐列相等', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 's1', boundBy: 'user' })
    const provider = () => {
      const map = bindingsByTask(env.db)
      return listTasks(env.db, { limit: 50 }).map(task => ({ ...task, bindings: map.get(task.id) ?? [] }))
    }
    const watch = createExecutionWatch({ tasksProvider: provider, anchors: new Map([['s1', anchorWith({ staleMin: 6, done: 1, total: 2, percent: 50 })]]) })
    const before = JSON.stringify(listTasks(env.db, { limit: 50 }))
    const rows = watch.sync()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].percent, 50)
    assert.equal(rows[0].staleMin, 6)
    assert.equal(rows[0].state, 'stale')
    assert.equal(JSON.stringify(listTasks(env.db, { limit: 50 })), before, 'sync() 不得改动任何账本列')
    watch.dispose()
  } finally {
    env.cleanup()
  }
})

test('dispose() 释放订阅并清空行集', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 's1', boundBy: 'user' })
    const events = []
    const anchorClient = {
      mode: 'service',
      subscribe(listener, sessionId) {
        events.push('sub:' + sessionId)
        return () => events.push('off:' + sessionId)
      },
    }
    const provider = () => [{ id: created.task.id, stage: 'execution', bindings: [{ sessionId: 's1' }] }]
    const watch = createExecutionWatch({ tasksProvider: provider, anchorClient, anchors: new Map([['s1', anchorWith({ staleMin: 1 })]]) })
    watch.sync()
    assert.equal(watch.subscribed, 1)
    assert.equal(watch.size, 1)
    watch.dispose()
    assert.deepEqual(events, ['sub:s1', 'off:s1'])
    assert.equal(watch.size, 0)
    assert.equal(watch.subscribed, 0)
  } finally {
    env.cleanup()
  }
})

test('只读不变量闸：watch.js 不 import 账本/DB，也不含写 SQL 字面（反向验证见注释）', () => {
  const source = fs.readFileSync(new URL('../lib/src/watch.js', import.meta.url), 'utf8')
  const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1])
  assert.deepEqual(imports, ['./watch-states.js'], 'watch.js 只允许 import 纯状态机：' + JSON.stringify(imports))
  for (const banned of ['./ledger.js', './db.js', 'node:sqlite']) {
    assert.equal(source.includes("'" + banned + "'"), false, '禁止 import ' + banned)
  }
  // Reverse verification: adding `import { listTasks } from './ledger.js'` (or any
  // INSERT/UPDATE/DELETE literal) above makes this assertion red.
  for (const verb of ['INSERT', 'UPDATE', 'DELETE']) {
    assert.equal(new RegExp('\\b' + verb + '\\b').test(source), false, 'watch.js 不得出现 ' + verb)
  }
  const states = fs.readFileSync(new URL('../lib/src/watch-states.js', import.meta.url), 'utf8')
  assert.equal(/from '[^']*(ledger|db)/.test(states), false, 'watch-states.js 同样不得依赖存储层')
})
