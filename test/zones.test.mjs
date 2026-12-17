import test from 'node:test'
import assert from 'node:assert/strict'
import { DONE_CHECKLIST_THRESHOLD, DONE_PROGRESS_THRESHOLD, FLOW, checkGate, checkModelAuthority, isAdjacentForward, nextStage, planRatio } from '../lib/src/zones.js'
import { STAGES } from '../lib/src/schema.js'

const READY_FOR_REQUIREMENTS = {
  stage: 'requirements',
  source: 'manual',
  objective: '把看板的五区门槛做成可校验的硬约束',
  requirements: '五区准入条件逐条可断言',
  acceptance: '四条迁移各有通过/拒绝断言',
}

const PLAN_CACHE_OK = { ok: true, tasksTotal: 6, tasksDone: 6, checklistTotal: 2, checklistDone: 2 }
const BINDING = { sessionId: 'sess-1' }
const ACTIVE_ANCHOR = { time: { steps: 3 }, board: { enabled: false } }

test('阶段顺序与相邻判定：显示五区、流转四区（搁置是旁路）', () => {
  /* Display order carries parked, forward flow does not — finishing a card
     must not require parking it first. */
  assert.deepEqual([...STAGES], ['requirements', 'plan', 'execution', 'parked', 'done'])
  assert.deepEqual([...FLOW], ['requirements', 'plan', 'execution', 'done'])
  assert.equal(nextStage('requirements'), 'plan')
  assert.equal(nextStage('execution'), 'done')
  assert.equal(nextStage('parked'), null, '搁置区不在流转线上')
  assert.equal(nextStage('done'), null)
  assert.equal(isAdjacentForward('plan', 'execution'), true)
  assert.equal(isAdjacentForward('execution', 'done'), true, 'execution → done 必须仍然相邻')
  assert.equal(isAdjacentForward('requirements', 'plan'), true)
  assert.equal(isAdjacentForward('requirements', 'execution'), false)
})

test('requirements→plan：三条字段缺失各自单独可触发（门槛从 concept 下移到这里）', () => {
  const planReady = { ...READY_FOR_REQUIREMENTS, planSlug: 'demo', planRoot: '/plans/demo' }
  const planCtx = { planCache: PLAN_CACHE_OK, hasSpec: true }
  assert.deepEqual(checkGate({ ...planReady }, 'plan', planCtx), { ok: true, code: 'OK', missing: [] })

  const shortObjective = checkGate({ ...planReady, objective: '太短' }, 'plan', planCtx)
  assert.equal(shortObjective.ok, false)
  assert.deepEqual(shortObjective.missing.map(item => item.field), ['objective'])

  const noAcceptance = checkGate({ ...planReady, acceptance: '  ' }, 'plan', planCtx)
  assert.equal(noAcceptance.ok, false)
  assert.deepEqual(noAcceptance.missing.map(item => item.field), ['acceptance'])

  const noRequirements = checkGate({ ...planReady, requirements: '' }, 'plan', planCtx)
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
  const card = { ...READY_FOR_REQUIREMENTS, stage: 'requirements' }
  const skip = checkGate(card, 'execution', { actor: 'user' })
  assert.equal(skip.ok, false)
  assert.equal(skip.code, 'STAGE_SKIP')

  const modelForce = checkGate(card, 'execution', { actor: 'model', force: true })
  assert.equal(modelForce.ok, false)
  assert.equal(modelForce.code, 'FORCE_HUMAN_ONLY')

  const userForce = checkGate(card, 'execution', { actor: 'user', force: true })
  assert.equal(userForce.ok, true)
  assert.equal(userForce.forced, true)

  const backward = checkGate({ ...card, stage: 'plan' }, 'requirements', { actor: 'user' })
  assert.equal(backward.ok, false)
  assert.equal(backward.code, 'STAGE_BACKWARD')

  /* A retired stage is not a valid target any more. */
  const legacy = checkGate(card, 'concept', { actor: 'user', force: true })
  assert.equal(legacy.ok, false)
  assert.equal(legacy.code, 'INVALID_STAGE')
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

test('人工 override：tasks 未满被覆盖，记录 OVERRIDDEN、note 与两条警告', () => {
  const card = { ...PLAN_CARD, stage: 'execution' }
  const incomplete = { ok: true, tasksTotal: 6, tasksDone: 5, checklistTotal: 2, checklistDone: 2 }
  const result = checkGate(card, 'done', { actor: 'user', override: true, confirm: '  人工二次确认  ', planCache: incomplete })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'OVERRIDDEN')
  assert.equal(result.overridden, true)
  assert.equal(result.note, '人工二次确认')
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.warnings.map(item => item.field), ['tasks.md', 'override'])
})

test('人工 override：checklist <90% 仍走人工确认路径并记录 overridden', () => {
  const card = { ...PLAN_CARD, stage: 'execution' }
  const lowChecklist = { ok: true, tasksTotal: 6, tasksDone: 6, checklistTotal: 10, checklistDone: 5 }
  const result = checkGate(card, 'done', { actor: 'user', override: true, confirm: '清单未满，人工确认', planCache: lowChecklist })
  assert.equal(result.ok, true)
  assert.equal(result.code, 'OK', '普通门禁已能凭人工备注覆盖 checklist，不算新的 override')
  assert.equal(result.overridden, true)
  assert.equal(result.note, '清单未满，人工确认')
  assert.ok(result.warnings.some(item => item.field === 'checklist.md'))
})

test('人工 override：plan→done <85% 与 parked→done 可覆盖；普通满足不记 overridden', () => {
  const plan = checkGate(PLAN_CARD, 'done', { actor: 'user', override: true, confirm: '人工覆盖', planCache: PLAN_80 })
  assert.equal(plan.ok, true)
  assert.equal(plan.code, 'OVERRIDDEN')
  assert.equal(plan.overridden, true)
  assert.ok(plan.warnings.some(item => item.field === 'stage'))
  assert.ok(plan.warnings.some(item => item.field === 'override'))

  const parked = checkGate({ ...PLAN_CARD, stage: 'parked' }, 'done', { actor: 'user', override: true, confirm: '人工覆盖', planCache: PLAN_80 })
  assert.equal(parked.ok, true)
  assert.equal(parked.code, 'OVERRIDDEN')
  assert.equal(parked.overridden, true)
  assert.ok(parked.warnings.some(item => item.field === 'stage'))

  const ordinary = checkGate({ ...PLAN_CARD, stage: 'execution' }, 'done', { actor: 'user', override: true, confirm: '全部通过', planCache: PLAN_CACHE_OK })
  assert.equal(ordinary.ok, true)
  assert.equal(ordinary.code, 'OK')
  assert.equal(ordinary.overridden, undefined)
  assert.equal(ordinary.note, undefined)
  assert.deepEqual(ordinary.warnings, [])
})

test('人工 override：model 被拒、缺备注被拒，非 done 目标不受影响', () => {
  const card = { ...PLAN_CARD, stage: 'execution' }
  const model = checkGate(card, 'done', { actor: 'model', override: true, confirm: '模型说可以', planCache: PLAN_80 })
  assert.equal(model.ok, false)
  assert.equal(model.code, 'FORCE_HUMAN_ONLY')
  assert.equal(model.missing[0].field, 'override')

  const noNote = checkGate(card, 'done', { actor: 'user', override: true, confirm: '   ', planCache: PLAN_80 })
  assert.equal(noNote.ok, false)
  assert.equal(noNote.code, 'GATE_REJECTED')
  assert.equal(noNote.missing[0].field, 'confirm')

  const parked = checkGate(card, 'parked', { actor: 'user', override: true, confirm: '备注', planCache: PLAN_80 })
  assert.equal(parked.ok, true)
  assert.equal(parked.overridden, undefined)
})

/* The checklist is a reminder past 90%, and a human note is the only thing
   that closes a card below that bar. */
const CHECKLIST_OK = { ok: true, tasksTotal: 20, tasksDone: 20, checklistTotal: 20, checklistDone: 19 }
const CHECKLIST_EXACT_90 = { ok: true, tasksTotal: 20, tasksDone: 20, checklistTotal: 20, checklistDone: 18 }
const CHECKLIST_BELOW = { ok: true, tasksTotal: 20, tasksDone: 20, checklistTotal: 20, checklistDone: 17 }
const CHECKLIST_LOW = { ok: true, tasksTotal: 20, tasksDone: 20, checklistTotal: 20, checklistDone: 12 }

test('R4：checklist ≥90% 放行，未勾项降级为提醒', () => {
  const result = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: CHECKLIST_OK })
  assert.equal(result.ok, true)
  assert.deepEqual(result.missing, [])
  assert.equal(result.overridden, undefined, '95% 不是人工覆盖（高于 90% 线）')
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0].why, /剩 1 项按提醒处理/)

  const byModel = checkGate({ ...PLAN_CARD, stage: 'execution' }, 'done', { actor: 'model', planCache: CHECKLIST_OK })
  assert.equal(byModel.ok, true, '≥90% 与谁操作无关')

  const exact = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: CHECKLIST_EXACT_90 })
  assert.equal(exact.ok, true, '恰好 18/20＝90% 就在线上，必须放行')
  assert.equal(exact.overridden, undefined)
  assert.match(exact.warnings[0].why, /剩 2 项按提醒处理/)
})

test('R4：checklist <90% 由人带 confirm 备注可覆盖，事件记 overridden + note', () => {
  const justBelow = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: CHECKLIST_BELOW })
  assert.equal(justBelow.ok, false, '17/20＝85% 差一格也不放行')
  assert.match(justBelow.missing[0].why, /需 ≥90%/)

  const noNote = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: CHECKLIST_LOW })
  assert.equal(noNote.ok, false)
  assert.deepEqual(noNote.missing.map(item => item.field), ['checklist.md'])
  assert.match(noNote.missing[0].why, /需 ≥90%/)

  const byModel = checkGate(PLAN_CARD, 'done', { actor: 'model', planCache: CHECKLIST_LOW, confirm: '看过清单，剩余项不影响验收' })
  assert.equal(byModel.ok, false, '覆盖只能由人使用')

  const override = checkGate(PLAN_CARD, 'done', { actor: 'user', planCache: CHECKLIST_LOW, confirm: '看过清单，剩余项不影响验收' })
  assert.equal(override.ok, true)
  assert.equal(override.overridden, true)
  assert.equal(override.note, '看过清单，剩余项不影响验收')
  assert.equal(override.warnings.length, 1)

  const execution = checkGate({ ...PLAN_CARD, stage: 'execution' }, 'done', { actor: 'user', planCache: CHECKLIST_LOW })
  assert.equal(execution.ok, false, '执行区→完成区同样要过 checklist 闸')
})

test('R4：checklist 阈值常量是 0.9', () => {
  assert.equal(DONE_CHECKLIST_THRESHOLD, 0.9)
})
