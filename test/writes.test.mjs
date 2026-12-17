import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openTestDb, tempDir } from './lib/harness.mjs'
import { createTask, findTaskRow, listBindings, readEvents, upsertPlanCache } from '../lib/src/ledger.js'
import { createCard, hasSpecFile, linkCard, moveCard, patchCard, unlinkCard } from '../lib/src/writes.js'

const READY = {
  objective: '把大任务板的写面做稳',
  requirements: '五区门槛必须挡住不合规的卡',
  acceptance: '单测全绿且被拒的卡一行都不变',
}

function planCard(db, dir, options = {}) {
  const root = path.join(dir, options.slug ?? 'alpha')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'spec.md'), '# Spec: Alpha\n', 'utf8')
  const created = createTask(db, { title: '计划卡', source: 'plan', planSlug: options.slug ?? 'alpha', planRoot: root, stage: options.stage ?? 'plan', actor: 'user' })
  upsertPlanCache(db, {
    taskId: created.task.id,
    planSlug: options.slug ?? 'alpha',
    tasksTotal: options.total ?? 3,
    tasksDone: options.done ?? 3,
    checklistTotal: options.checklistTotal ?? 1,
    checklistDone: options.checklistDone ?? 1,
  })
  return created.task
}

async function withDb(fn) {
  const env = await openTestDb()
  const dir = tempDir('utb-writes-')
  try {
    return await fn(env.db, dir)
  } finally {
    env.cleanup()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('模型建卡总落在需求区且来源=手工；人可直接建在后面的区', async () => {
  await withDb((db) => {
    const byModel = createCard(db, { title: '模型卡', stage: 'execution', actor: 'model' })
    assert.equal(byModel.ok, true)
    assert.equal(byModel.task.stage, 'requirements', 'concept 已退休，新生卡落需求区')
    assert.equal(byModel.task.source, 'manual')

    const byUser = createCard(db, { title: '人工卡', stage: 'execution', actor: 'user' })
    assert.equal(byUser.task.stage, 'execution')
  })
})

test('需求→计划：缺字段时拒绝，missing 逐条指出，卡一行不变', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '目标不清的卡', actor: 'user' }).task
    const before = findTaskRow(db, card.id)
    const result = moveCard(db, { id: card.id, to: 'plan', actor: 'model' })
    assert.equal(result.ok, false)
    assert.equal(result.gate.code, 'GATE_REJECTED')
    assert.deepEqual(result.gate.missing.map(item => item.field).sort(), ['acceptance', 'objective', 'planSlug', 'requirements', 'spec.md', 'tasks.md'])
    const after = findTaskRow(db, card.id)
    assert.equal(after.stage, before.stage)
    assert.equal(after.revision, before.revision)
    assert.ok(result.cursor, '被拒也要留 stage.rejected 事件')
  })
})

test('需求→计划：字段齐全时通过并推进 revision', async () => {
  await withDb((db, dir) => {
    const card = planCard(db, path.join(dir, 'ready-req'), { slug: 'ready-req', total: 2, done: 0, stage: 'requirements' })
    const patched = patchCard(db, { id: card.id, actor: 'user', ...READY }).task
    const result = moveCard(db, { id: card.id, to: 'plan', actor: 'model' })
    assert.equal(result.ok, true, JSON.stringify(result.gate ?? result.error))
    assert.equal(result.task.stage, 'plan')
    assert.equal(result.task.revision, patched.revision + 1)
    assert.equal(result.gate.code, 'OK')
  })
})

test('跳区：模型 force 被拒，人 force 通过并记录 forced', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '跳区卡', actor: 'user', ...READY }).task
    const byModel = moveCard(db, { id: card.id, to: 'execution', actor: 'model', force: true })
    assert.equal(byModel.ok, false)
    assert.equal(byModel.gate.code, 'FORCE_HUMAN_ONLY')

    const byUser = moveCard(db, { id: card.id, to: 'execution', actor: 'user', force: true })
    assert.equal(byUser.ok, true)
    assert.equal(byUser.task.stage, 'execution')
    assert.equal(byUser.gate.forced, true)
  })
})

test('手工卡的 done 只能由人确认：模型 HUMAN_ONLY，人缺 confirm 仍被拒', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '手工卡', actor: 'user', stage: 'execution', ...READY }).task
    const byModel = moveCard(db, { id: card.id, to: 'done', actor: 'model', confirm: '模型说做完了' })
    assert.equal(byModel.ok, false)
    assert.equal(byModel.gate.code, 'HUMAN_ONLY')

    const noConfirm = moveCard(db, { id: card.id, to: 'done', actor: 'user' })
    assert.equal(noConfirm.ok, false)
    assert.ok(noConfirm.gate.missing.some(item => item.field === 'confirm'))

    const byUser = moveCard(db, { id: card.id, to: 'done', actor: 'user', confirm: '人已验收：看板打开正常' })
    assert.equal(byUser.ok, true)
    assert.equal(byUser.task.stage, 'done')
  })
})

test('计划卡：任务全勾选时模型可以收尾，未勾满则拒绝', async () => {
  await withDb((db, dir) => {
    const ready = planCard(db, path.join(dir, 'ready'), { slug: 'ready', total: 3, done: 3, stage: 'execution' })
    linkCard(db, { id: ready.id, sessionId: 'sess-ready', actor: 'user' })
    const anchors = { 'sess-ready': { time: { steps: 4 }, board: { enabled: true } } }
    const moved = moveCard(db, { id: ready.id, to: 'done', actor: 'model', anchors })
    assert.equal(moved.ok, true, JSON.stringify(moved.gate ?? moved.error))

    const partial = planCard(db, path.join(dir, 'partial'), { slug: 'partial', total: 3, done: 2, stage: 'execution' })
    linkCard(db, { id: partial.id, sessionId: 'sess-partial', actor: 'user' })
    const rejected = moveCard(db, {
      id: partial.id,
      to: 'done',
      actor: 'model',
      anchors: { 'sess-partial': { time: { steps: 2 } } },
    })
    assert.equal(rejected.ok, false)
    assert.ok(rejected.gate.missing.some(item => item.field === 'tasks.md'))
  })
})

test('乐观并发：revision 不匹配返回 CONFLICT 且不改任何列', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '并发卡', actor: 'user' }).task
    const stale = patchCard(db, { id: card.id, expectedRevision: card.revision + 5, title: '想改' })
    assert.equal(stale.ok, false)
    assert.equal(stale.error.code, 'CONFLICT')
    const row = findTaskRow(db, card.id)
    assert.equal(row.title, '并发卡')
    assert.equal(row.revision, card.revision)

    const ok = patchCard(db, { id: card.id, expectedRevision: card.revision, actor: 'model', objective: READY.objective })
    assert.equal(ok.ok, true)
    assert.equal(ok.task.objective, READY.objective)
    assert.deepEqual(ok.changed, ['objective'])
  })
})

test('绑定与解绑幂等', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '绑定卡', actor: 'user' }).task
    const first = linkCard(db, { id: card.id, sessionId: 'sess-1', sessionTitle: '一号会话', actor: 'model' })
    assert.equal(first.ok, true)
    assert.equal(first.existed, false)
    const again = linkCard(db, { id: card.id, sessionId: 'sess-1', actor: 'model' })
    assert.equal(again.existed, true)
    assert.equal(again.cursor, null, '重复绑定不追加事件')
    assert.equal(listBindings(db, card.id).length, 1)

    const removed = unlinkCard(db, { id: card.id, sessionId: 'sess-1', actor: 'model' })
    assert.equal(removed.removed, true)
    const removedAgain = unlinkCard(db, { id: card.id, sessionId: 'sess-1', actor: 'model' })
    assert.equal(removedAgain.removed, false)
    assert.equal(listBindings(db, card.id).length, 0)
  })
})

test('hasSpecFile 只认计划目录里的 spec.md', async () => {
  const dir = tempDir('utb-spec-')
  try {
    assert.equal(hasSpecFile(''), false)
    assert.equal(hasSpecFile(path.join(dir, 'missing')), false)
    fs.mkdirSync(path.join(dir, 'alpha'), { recursive: true })
    assert.equal(hasSpecFile(path.join(dir, 'alpha')), false)
    fs.writeFileSync(path.join(dir, 'alpha', 'spec.md'), '# Spec\n', 'utf8')
    assert.equal(hasSpecFile(path.join(dir, 'alpha')), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('搁置 → 执行：带 resume 时写 task.resume 事件，但绝不伪报「已下发」', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '搁置卡', stage: 'execution', actor: 'user', ...READY }).task
    linkCard(db, { id: card.id, sessionId: 'sess-resume', actor: 'user' })
    /* 先按人工意图搁置 */
    const parked = moveCard(db, { id: card.id, to: 'parked', actor: 'user' })
    assert.equal(parked.ok, true, JSON.stringify(parked.gate ?? parked.error))
    assert.equal(parked.task.stage, 'parked')
    assert.equal(parked.resume, null, '进搁置区不是续跑')

    /* 拖回执行区：续跑意图 */
    const back = moveCard(db, { id: card.id, to: 'execution', actor: 'user', resume: true })
    assert.equal(back.ok, true, JSON.stringify(back.gate ?? back.error))
    assert.equal(back.task.stage, 'execution')
    assert.equal(back.resume.ok, true)
    assert.equal(back.resume.sessionId, 'sess-resume')
    assert.equal(back.resume.sent, false, '没有宿主下发通道时必须为 false')
    assert.equal(back.resume.reason, 'NO_HOST_CHANNEL')
    assert.ok(back.resume.prompt.includes('搁置卡'), '续跑指令要带卡标题')

    const resumes = db.prepare("SELECT * FROM event WHERE kind = 'task.resume' ORDER BY cursor").all()
    assert.equal(resumes.length, 1, '续跑必须留一条 task.resume 事件')
    assert.equal(JSON.parse(resumes[0].payload).sessionId, 'sess-resume')
  })
})

test('搁置 → 执行：没有可接续会话时明确拒绝，不静默搬家', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '无会话卡', stage: 'execution', actor: 'user', ...READY }).task
    const parked = moveCard(db, { id: card.id, to: 'parked', actor: 'user' })
    assert.equal(parked.ok, true)
    const back = moveCard(db, { id: card.id, to: 'execution', actor: 'user', resume: true })
    assert.equal(back.resume.ok, false)
    assert.equal(back.resume.reason, 'NO_SESSION')
    assert.equal(db.prepare("SELECT COUNT(*) c FROM event WHERE kind = 'task.resume'").get().c, 0, '没会话就不该留续跑事件')
  })
})

test('搁置区门禁：只有人能拖进；模型被拒且卡不动', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '模型想搁置', stage: 'execution', actor: 'user', ...READY }).task
    const byModel = moveCard(db, { id: card.id, to: 'parked', actor: 'model' })
    assert.equal(byModel.ok, false)
    assert.equal(byModel.gate.code, 'HUMAN_ONLY')
    assert.equal(findTaskRow(db, card.id).stage, 'execution', '被拒不得改列')
    const byUser = moveCard(db, { id: card.id, to: 'parked', actor: 'user' })
    assert.equal(byUser.ok, true)
  })
})

test('完成区：checklist <90% 时人工 confirm 覆盖放行，事件带 overridden + note', async () => {
  await withDb((db, dir) => {
    const card = planCard(db, dir, { stage: 'execution', total: 4, done: 4, checklistTotal: 4, checklistDone: 2 })
    const rejected = moveCard(db, { id: card.id, to: 'done', actor: 'user' })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error.code, 'GATE_REJECTED', '没有备注就是硬拒')
    assert.equal(findTaskRow(db, card.id).stage, 'execution')

    const moved = moveCard(db, { id: card.id, to: 'done', actor: 'user', confirm: '清单剩两项是文档待补，功能已验收' })
    assert.equal(moved.ok, true)
    assert.equal(moved.gate.overridden, true)
    assert.equal(moved.gate.note, '清单剩两项是文档待补，功能已验收')
    assert.equal(moved.gate.warnings.length, 1)
    const events = readEvents(db, { limit: 20 }).filter(event => event.kind === 'stage.moved' && event.taskId === card.id)
    assert.equal(events.length, 1)
    assert.equal(events[0].payload.overridden, true)
    assert.equal(events[0].payload.note, '清单剩两项是文档待补，功能已验收')
  })
})

test('完成区：checklist ≥90% 无需备注即可关闭，gate.warnings 提醒未勾项', async () => {
  await withDb((db, dir) => {
    const card = planCard(db, dir, { stage: 'execution', total: 21, done: 21, checklistTotal: 21, checklistDone: 20 })
    const moved = moveCard(db, { id: card.id, to: 'done', actor: 'user' })
    assert.equal(moved.ok, true, '20/21 在 90% 线上')
    const exact = planCard(db, dir, { slug: 'beta', stage: 'execution', total: 10, done: 10, checklistTotal: 10, checklistDone: 9 })
    const exactMoved = moveCard(db, { id: exact.id, to: 'done', actor: 'user' })
    assert.equal(exactMoved.ok, true, '9/10 恰好 90%，无需备注')
    assert.equal(moved.gate.overridden, undefined)
    assert.equal(moved.gate.warnings.length, 1)
    assert.match(moved.gate.warnings[0].why, /提醒/)
    const events = readEvents(db, { limit: 20 }).filter(event => event.kind === 'stage.moved' && event.taskId === card.id)
    assert.equal(events.length, 1)
    assert.equal(events[0].payload.overridden, undefined, '不是覆盖就不记 overridden')
  })
})

test('完成区：人工 override 覆盖未勾满任务，stage.moved 记录 overridden + note', async () => {
  await withDb((db, dir) => {
    const card = planCard(db, dir, { stage: 'execution', total: 4, done: 2, checklistTotal: 2, checklistDone: 2 })
    const rejected = moveCard(db, { id: card.id, to: 'done', actor: 'user', confirm: '人工验收' })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error.code, 'GATE_REJECTED')
    assert.ok(rejected.gate.missing.some(item => item.field === 'tasks.md'))
    assert.equal(findTaskRow(db, card.id).stage, 'execution')

    const note = '人工二次确认：剩余两项已在别处验收'
    const moved = moveCard(db, { id: card.id, to: 'done', actor: 'user', confirm: note, override: true })
    assert.equal(moved.ok, true, JSON.stringify(moved.gate ?? moved.error))
    assert.equal(moved.task.stage, 'done')
    assert.equal(moved.gate.code, 'OVERRIDDEN')
    assert.equal(moved.gate.overridden, true)
    assert.equal(moved.gate.note, note)
    assert.ok(moved.gate.warnings.some(item => item.field === 'tasks.md'))
    assert.ok(moved.gate.warnings.some(item => item.field === 'override'))
    const events = readEvents(db, { limit: 20 }).filter(event => event.kind === 'stage.moved' && event.taskId === card.id)
    assert.equal(events.length, 1)
    assert.equal(events[0].payload.overridden, true)
    assert.equal(events[0].payload.note, note)
  })
})
