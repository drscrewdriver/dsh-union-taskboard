import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openTestDb, tempDir } from './lib/harness.mjs'
import { createTask, findTaskRow, listBindings, upsertPlanCache } from '../src/ledger.js'
import { createCard, hasSpecFile, linkCard, moveCard, patchCard, unlinkCard } from '../src/writes.js'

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

test('模型建卡总落在概念区且来源=手工；人可直接建在后面的区', async () => {
  await withDb((db) => {
    const byModel = createCard(db, { title: '模型卡', stage: 'execution', actor: 'model' })
    assert.equal(byModel.ok, true)
    assert.equal(byModel.task.stage, 'concept')
    assert.equal(byModel.task.source, 'manual')

    const byUser = createCard(db, { title: '人工卡', stage: 'requirements', actor: 'user' })
    assert.equal(byUser.task.stage, 'requirements')
  })
})

test('概念→需求：缺字段时拒绝，missing 逐条指出，卡一行不变', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '目标不清的卡', actor: 'user' }).task
    const before = findTaskRow(db, card.id)
    const result = moveCard(db, { id: card.id, to: 'requirements', actor: 'model' })
    assert.equal(result.ok, false)
    assert.equal(result.gate.code, 'GATE_REJECTED')
    assert.deepEqual(result.gate.missing.map(item => item.field).sort(), ['acceptance', 'objective', 'requirements'])
    const after = findTaskRow(db, card.id)
    assert.equal(after.stage, before.stage)
    assert.equal(after.revision, before.revision)
    assert.ok(result.cursor, '被拒也要留 stage.rejected 事件')
  })
})

test('概念→需求：字段齐全时通过并推进 revision', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '合规卡', actor: 'user', ...READY }).task
    const result = moveCard(db, { id: card.id, to: 'requirements', actor: 'model' })
    assert.equal(result.ok, true)
    assert.equal(result.task.stage, 'requirements')
    assert.equal(result.task.revision, card.revision + 1)
    assert.equal(result.gate.code, 'OK')
  })
})

test('跳区：模型 force 被拒，人 force 通过并记录 forced', async () => {
  await withDb((db) => {
    const card = createCard(db, { title: '跳区卡', actor: 'user', ...READY }).task
    const byModel = moveCard(db, { id: card.id, to: 'plan', actor: 'model', force: true })
    assert.equal(byModel.ok, false)
    assert.equal(byModel.gate.code, 'FORCE_HUMAN_ONLY')

    const byUser = moveCard(db, { id: card.id, to: 'plan', actor: 'user', force: true })
    assert.equal(byUser.ok, true)
    assert.equal(byUser.task.stage, 'plan')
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
