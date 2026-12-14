import test from 'node:test'
import assert from 'node:assert/strict'
import { openTestDb } from './lib/harness.mjs'
import { addBinding, appendEvent, createTask, deleteTask, getPlanCache, listBindings, moveStage, readEvents, removeBinding, updateTask, upsertPlanCache } from '../lib/src/ledger.js'

test('createTask 追加一条事件并返回可读编号', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '第一张卡', actor: 'test' })
    assert.equal(created.ok, true)
    assert.equal(created.task.code, 'UT-1')
    assert.equal(created.task.revision, 1)
    const events = readEvents(env.db, { since: 0 })
    assert.equal(events.length, 1)
    assert.equal(events[0].kind, 'task.created')
    assert.equal(events[0].cursor, 1)
  } finally {
    env.cleanup()
  }
})

test('旧 revision 提交返回 CONFLICT 且零列变更', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '并发卡', actor: 'test' })
    const first = updateTask(env.db, { id: created.task.id, expectedRevision: 1, title: '改一次', actor: 'test' })
    assert.equal(first.ok, true)
    assert.equal(first.task.revision, 2)
    const stale = updateTask(env.db, { id: created.task.id, expectedRevision: 1, title: '旧 revision 写入', actor: 'test' })
    assert.equal(stale.ok, false)
    assert.equal(stale.error.code, 'CONFLICT')
    assert.equal(stale.error.current, 2)
    const fresh = createTask(env.db, { title: 'noop' })
    assert.equal(fresh.ok, true)
    const row = env.db.prepare('SELECT title, revision FROM big_task WHERE id = ?').get(created.task.id)
    assert.equal(row.title, '改一次')
    assert.equal(Number(row.revision), 2)
  } finally {
    env.cleanup()
  }
})

test('每次写操作恰好一条事件，增量读不重不漏', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '事件卡', actor: 'test' })
    const updated = updateTask(env.db, { id: created.task.id, objective: '让目标更清晰八个字', actor: 'test' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 'sess-1', sessionTitle: '会话一', boundBy: 'test' })
    const all = readEvents(env.db, { since: 0 })
    assert.deepEqual(all.map(event => event.kind), ['task.created', 'task.updated', 'binding.added'])
    const tail = readEvents(env.db, { since: all[0].cursor })
    assert.deepEqual(tail.map(event => event.kind), ['task.updated', 'binding.added'])
    assert.equal(tail[0].cursor, updated.cursor)
  } finally {
    env.cleanup()
  }
})

test('拒绝的迁移落 stage.rejected 且卡阶段不变', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '被拒卡', actor: 'test' })
    const rejected = moveStage(env.db, {
      id: created.task.id,
      to: 'requirements',
      actor: 'model',
      gate: { ok: false, code: 'GATE_REJECTED', missing: [{ field: 'objective', why: '目标太短' }] },
    })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error.missing[0].field, 'objective')
    const row = env.db.prepare('SELECT stage FROM big_task WHERE id = ?').get(created.task.id)
    assert.equal(row.stage, 'requirements')
    const kinds = readEvents(env.db, { since: 0 }).map(event => event.kind)
    assert.deepEqual(kinds, ['task.created', 'stage.rejected'])
  } finally {
    env.cleanup()
  }
})

test('绑定的幂等与非幂等各只产生一条事件', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '绑定卡', actor: 'test' })
    const first = addBinding(env.db, { taskId: created.task.id, sessionId: 'sess-1', sessionTitle: '一', boundBy: 'test' })
    assert.equal(first.existed, false)
    const again = addBinding(env.db, { taskId: created.task.id, sessionId: 'sess-1', boundBy: 'test' })
    assert.equal(again.existed, true)
    assert.equal(again.cursor, null)
    assert.equal(listBindings(env.db, created.task.id).length, 1)
    const removed = removeBinding(env.db, { taskId: created.task.id, sessionId: 'sess-1', actor: 'test' })
    assert.equal(removed.removed, true)
    const kinds = readEvents(env.db, { since: 0 }).map(event => event.kind)
    assert.deepEqual(kinds, ['task.created', 'binding.added', 'binding.removed'])
  } finally {
    env.cleanup()
  }
})

test('plan_cache 写入可读回，且删除卡级联清缓存、事件保留', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '计划卡', stage: 'plan', source: 'plan', planSlug: 'demo', planRoot: '/tmp/demo', actor: 'scan' })
    assert.equal(created.ok, true)
    upsertPlanCache(env.db, {
      taskId: created.task.id,
      planSlug: 'demo',
      tasksTotal: 4,
      tasksDone: 2,
      checklistTotal: 3,
      checklistDone: 1,
      phases: [{ name: 'Phase 1', total: 4, done: 2 }],
      currentPhase: 'Phase 1',
      nextItems: [{ text: '条目 3', phase: 'Phase 1' }],
      planMtime: 1234,
    })
    const cache = getPlanCache(env.db, created.task.id)
    assert.equal(cache.tasksTotal, 4)
    assert.equal(cache.tasksDone, 2)
    assert.deepEqual(cache.nextItems, [{ text: '条目 3', phase: 'Phase 1' }])
    addBinding(env.db, { taskId: created.task.id, sessionId: 'sess-9', boundBy: 'test' })
    const before = readEvents(env.db, { since: 0 }).length
    const deleted = deleteTask(env.db, { id: created.task.id, actor: 'test' })
    assert.equal(deleted.ok, true)
    assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM binding').get().n, 0)
    assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM plan_cache').get().n, 0)
    const after = readEvents(env.db, { since: 0 })
    assert.equal(after.length, before + 1)
    assert.equal(after[after.length - 1].kind, 'task.deleted')
  } finally {
    env.cleanup()
  }
})

test('force 迁移落 stage.moved(forced:true)，非人 force 由 zones 拒绝', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '强制迁移卡', actor: 'test' })
    const forced = moveStage(env.db, {
      id: created.task.id,
      to: 'done',
      actor: 'user',
      forced: true,
      gate: { ok: true },
    })
    assert.equal(forced.ok, true)
    assert.equal(forced.task.stage, 'done')
    const events = readEvents(env.db, { since: 0 }).filter(event => event.kind === 'stage.moved')
    assert.equal(events.length, 1)
    assert.equal(events[0].payload.forced, true)
    assert.equal(events[0].payload.from, 'requirements')
    assert.equal(events[0].payload.to, 'done')
  } finally {
    env.cleanup()
  }
})

test('未知事件类型被拒（防止错拼的审计事件静默落库）', async () => {
  const env = await openTestDb()
  try {
    assert.throws(() => appendEvent(env.db, { kind: 'task.bogus' }), error => error.code === 'INVALID_EVENT')
  } finally {
    env.cleanup()
  }
})
