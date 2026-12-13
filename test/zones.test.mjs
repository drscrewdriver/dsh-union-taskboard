import test from 'node:test'
import assert from 'node:assert/strict'
import { DONE_PROGRESS_THRESHOLD, checkGate, checkModelAuthority, isAdjacentForward, nextStage, planRatio } from '../src/zones.js'

const READY_FOR_REQUIREMENTS = {
  stage: 'concept',
  source: 'manual',
  objective: '把看板的五区门槛做成可校验的硬约束',
  requirements: '五区准入条件逐条可断言',
  acceptance: '四条迁移各有通过/拒绝断言',
}

const PLAN_CACHE_OK = { ok: true, tasksTotal: 6, tasksDone: 6, checklistTotal: 2, checklistDone: 2 }
const BINDING = { sessionId: 'sess-1' }
const ACTIVE_ANCHOR = { time: { steps: 3 }, board: { enabled: false } }

test('阶段顺序与相邻判定', () => {
  assert.equal(nextStage('concept'), 'requirements')
  assert.equal(nextStage('done'), null)
  assert.equal(isAdjacentForward('plan', 'execution'), true)
  assert.equal(isAdjacentForward('concept', 'plan'), false)
})

test('concept→requirements：三条缺失各自单独可触发', () => {
  assert.deepEqual(checkGate({ ...READY_FOR_REQUIREMENTS }, 'requirements'), { ok: true, code: 'OK', missing: [] })

  const shortObjective = checkGate({ ...READY_FOR_REQUIREMENTS, objective: '太短' }, 'requirements')
  assert.equal(shortObjective.ok, false)
  assert.deepEqual(shortObjective.missing.map(item => item.field), ['objective'])

  const noAcceptance = checkGate({ ...READY_FOR_REQUIREMENTS, acceptance: '  ' }, 'requirements')
  assert.equal(noAcceptance.ok, false)
  assert.deepEqual(noAcceptance.missing.map(item => item.field), ['acceptance'])

  const noRequirements = checkGate({ ...READY_FOR_REQUIREMENTS, requirements: '' }, 'requirements')
  assert.equal(noRequirements.ok, false)
  assert.deepEqual(noRequirements.missing.map(item => item.field), ['requirements'])
})

test('requirements→plan：无计划目录 / tasks.md 无勾选 / 缺 spec 三种情况分别拒绝', () => {
  const base = { ...READY_FOR_REQUIREMENTS, stage: 'requirements', planSlug: 'demo', planRoot: '/plans/demo' }
  assert.equal(checkGate(base, 'plan', { planCache: PLAN_CACHE_OK, hasSpec: true }).ok, true)

  const noPlan = checkGate({ ...base, planSlug: '', planRoot: '' }, 'plan', { planCache: PLAN_CACHE_OK, hasSpec: true })
  assert.equal(noPlan.ok, false)
  assert.ok(noPlan.missing.some(item => item.field === 'planSlug'))

  const emptyTasks = checkGate(base, 'plan', { planCache: { ok: false, tasksTotal: 0 }, hasSpec: true })
  assert.equal(emptyTasks.ok, false)
  assert.ok(emptyTasks.missing.some(item => item.field === 'tasks.md'))

  const noSpec = checkGate(base, 'plan', { planCache: PLAN_CACHE_OK, hasSpec: false })
  assert.equal(noSpec.ok, false)
  assert.ok(noSpec.missing.some(item => item.field === 'spec.md'))
})

test('plan→execution：无绑定 / 有绑定无活动 / 有活动 三分支', () => {
  const card = { ...READY_FOR_REQUIREMENTS, stage: 'plan', planSlug: 'demo', planRoot: '/plans/demo' }
  const noBinding = checkGate(card, 'execution', { bindings: [], anchors: {} })
  assert.equal(noBinding.ok, false)
  assert.deepEqual(noBinding.missing.map(item => item.field), ['binding'])

  const idle = checkGate(card, 'execution', {
    bindings: [BINDING],
    anchors: { 'sess-1': { time: { steps: 0 }, board: { enabled: false } } },
  })
  assert.equal(idle.ok, false)
  assert.deepEqual(idle.missing.map(item => item.field), ['anchor'])

  const active = checkGate(card, 'execution', { bindings: [BINDING], anchors: { 'sess-1': ACTIVE_ANCHOR } })
  assert.equal(active.ok, true)
})

test('execution→done 计划卡：未全勾 / Must Pass 未全勾分别拒绝', () => {
  const card = { ...READY_FOR_REQUIREMENTS, stage: 'execution', planSlug: 'demo', planRoot: '/plans/demo', source: 'plan' }
  const incomplete = checkGate(card, 'done', { planCache: { ...PLAN_CACHE_OK, tasksDone: 5 } })
  assert.equal(incomplete.ok, false)
  assert.ok(incomplete.missing.some(item => item.field === 'tasks.md'))

  const checklistOpen = checkGate(card, 'done', { planCache: { ...PLAN_CACHE_OK, checklistDone: 1 } })
  assert.equal(checklistOpen.ok, false)
  assert.ok(checklistOpen.missing.some(item => item.field === 'checklist.md'))

  assert.equal(checkGate(card, 'done', { planCache: PLAN_CACHE_OK }).ok, true)
})

test('execution→done 手工卡：model 必拒，user+confirm 才通过', () => {
  const card = { ...READY_FOR_REQUIREMENTS, stage: 'execution', source: 'manual' }
  const asModel = checkGate(card, 'done', { actor: 'model' })
  assert.equal(asModel.ok, false)
  assert.ok(asModel.missing.some(item => item.field === 'actor'))

  const userWithoutConfirm = checkGate(card, 'done', { actor: 'user' })
  assert.equal(userWithoutConfirm.ok, false)
  assert.ok(userWithoutConfirm.missing.some(item => item.field === 'confirm'))

  assert.equal(checkGate(card, 'done', { actor: 'user', confirm: '人工验收：脚本与看板都跑过' }).ok, true)
  assert.equal(checkModelAuthority(card, 'done').code, 'HUMAN_ONLY')
})

test('跳区与回退：无 force 拒绝；force 仅人可用', () => {
  const card = { ...READY_FOR_REQUIREMENTS, stage: 'concept' }
  const skip = checkGate(card, 'plan', { actor: 'user' })
  assert.equal(skip.ok, false)
  assert.equal(skip.code, 'STAGE_SKIP')

  const modelForce = checkGate(card, 'plan', { actor: 'model', force: true })
  assert.equal(modelForce.ok, false)
  assert.equal(modelForce.code, 'FORCE_HUMAN_ONLY')

  const userForce = checkGate(card, 'plan', { actor: 'user', force: true })
  assert.equal(userForce.ok, true)
  assert.equal(userForce.forced, true)

  const backward = checkGate({ ...card, stage: 'plan' }, 'concept', { actor: 'user' })
  assert.equal(backward.ok, false)
  assert.equal(backward.code, 'STAGE_BACKWARD')
})

const PLAN_85 = { ok: true, tasksTotal: 20, tasksDone: 17, checklistTotal: 2, checklistDone: 2 }
const PLAN_80 = { ok: true, tasksTotal: 20, tasksDone: 16, checklistTotal: 2, checklistDone: 2 }
const PLAN_85_CHECKLIST_OPEN = { ok: true, tasksTotal: 20, tasksDone: 18, checklistTotal: 3, checklistDone: 2 }
const PLAN_CARD = { ...READY_FOR_REQUIREMENTS, stage: 'plan', source: 'plan', planSlug: 'demo', planRoot: '/plans/demo' }

test('R4：人 + 计划进度 ≥85% 允许 plan→done，结果带 relaxed', () => {
  const result = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: PLAN_85 })
  assert.equal(result.ok, true)
  assert.equal(result.relaxed, true)
  assert.deepEqual(result.missing, [])
})

test('R4：<85% 拒；checklist Must Pass 未满时即使 ≥85% 也拒', () => {
  // Below the threshold the skip is not relaxed at all: plain STAGE_SKIP.
  const low = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: PLAN_80 })
  assert.equal(low.ok, false)
  assert.equal(low.code, 'STAGE_SKIP')
  assert.equal(low.relaxed, undefined)

  const checklist = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: PLAN_85_CHECKLIST_OPEN })
  assert.equal(checklist.ok, false)
  assert.deepEqual(checklist.missing.map(item => item.field), ['checklist.md'])
})

test('R4：模型跨区仍拒；手工卡与 execution→done 不放松', () => {
  const model = checkGate(PLAN_CARD, 'done', { actor: 'model', planCache: PLAN_85 })
  assert.equal(model.ok, false)
  assert.equal(model.code, 'STAGE_SKIP')

  const manual = { ...READY_FOR_REQUIREMENTS, stage: 'plan', source: 'manual' }
  const manualSkip = checkGate(manual, 'done', { actor: 'user', planCache: PLAN_CACHE_OK })
  assert.equal(manualSkip.ok, false)
  assert.equal(manualSkip.code, 'STAGE_SKIP')

  const execution = { ...PLAN_CARD, stage: 'execution' }
  const strict = checkGate(execution, 'done', { actor: 'user', planCache: PLAN_80 })
  assert.equal(strict.ok, false)
  assert.deepEqual(strict.missing.map(item => item.field), ['tasks.md'])
  assert.equal(strict.relaxed, undefined)

  // Full progress keeps the original strict path with no relaxing marker.
  const full = checkGate(execution, 'done', { actor: 'user', planCache: PLAN_CACHE_OK })
  assert.equal(full.ok, true)
  assert.equal(full.relaxed, undefined)
})

test('R4：planRatio 与阈值常量', () => {
  assert.equal(planRatio({ tasksTotal: 20, tasksDone: 17 }), 0.85)
  assert.equal(planRatio({ tasksTotal: 0, tasksDone: 0 }), 0)
  assert.equal(planRatio(null), 0)
  assert.equal(DONE_PROGRESS_THRESHOLD, 0.85)
})
