import { STAGES, PARKED_STAGE } from './schema.js'
import type { Stage } from './schema.js'

/**
 * The forward path a card actually travels. `parked` is deliberately absent:
 * it is a side branch (a human shelves work), not a step on the way to done.
 * Keeping it out of the flow is what lets `execution → done` stay adjacent —
 * otherwise finishing would require parking first.
 */
export const FLOW: readonly Stage[] = Object.freeze(
  (STAGES as readonly Stage[]).filter(stage => stage !== PARKED_STAGE),
)

/** The gate projection of a card. Only the fields the gates read are required. */
export interface GateTask {
  stage?: string | null
  source?: string | null
  objective?: string | null
  requirements?: string | null
  acceptance?: string | null
  planSlug?: string | null
  planRoot?: string | null
}

/** The parsed plan cache a gate reads. */
export interface PlanCacheLike {
  ok?: boolean | null
  tasksTotal?: number | string | null
  tasksDone?: number | string | null
  checklistTotal?: number | string | null
  checklistDone?: number | string | null
  hasSpec?: boolean | null
}

export interface BindingLike {
  sessionId?: string | null
}

export interface GateContext {
  actor?: string | null
  planCache?: PlanCacheLike | null
  bindings?: Array<BindingLike | null> | null
  anchors?: Record<string, unknown> | null
  hasSpec?: boolean | null
  confirm?: string | null
  force?: boolean | null
  override?: boolean | null
}

export interface GateMissing {
  field: string
  why: string
}

export interface GateResult {
  ok: boolean
  code: string
  missing: GateMissing[]
  warnings?: GateMissing[]
  forced?: boolean
  relaxed?: boolean
  overridden?: boolean
  note?: string
}

/** Position of a stage in the five-zone display order (-1 when unknown). */
export function stageIndex(stage: string | null | undefined): number {
  return (STAGES as readonly string[]).indexOf(String(stage))
}

/** Position of a stage on the forward flow (-1 for `parked` or unknown). */
export function flowIndex(stage: string | null | undefined): number {
  return (FLOW as readonly string[]).indexOf(String(stage))
}

/** Next zone on the forward flow, or null at `done` / inside the parking zone. */
export function nextStage(stage: string | null | undefined): Stage | null {
  const index = flowIndex(stage)
  return index >= 0 && index < FLOW.length - 1 ? FLOW[index + 1] : null
}

/** Previous zone on the forward flow, or null at the first zone. */
export function previousStage(stage: string | null | undefined): Stage | null {
  const index = flowIndex(stage)
  return index > 0 ? FLOW[index - 1] : null
}

/** True when `to` is exactly one zone forward from `from` on the flow. */
export function isAdjacentForward(from: string | null | undefined, to: string | null | undefined): boolean {
  const start = flowIndex(from)
  const end = flowIndex(to)
  return start >= 0 && end === start + 1
}

/**
 * Plan progress a **human** needs to drag a plan card straight from `plan` to
 * `done`, skipping the execution zone.
 */
export const DONE_PROGRESS_THRESHOLD = 0.85

/**
 * Share of `checklist.md` Must Pass rows a plan card needs for the checklist to
 * stop blocking `done`. Below it the checklist is a hard stop unless a human
 * writes a `confirm` note, which overrides it and is recorded in the event.
 * At or above it the leftover rows are reported as reminders, not as a refusal.
 */
export const DONE_CHECKLIST_THRESHOLD = 0.9

/** `done/total` of a parsed plan cache; 0 when unreadable or empty. */
export function planRatio(cache: PlanCacheLike | null | undefined): number {
  const total = Number(cache?.tasksTotal ?? 0)
  const done = Number(cache?.tasksDone ?? 0)
  if (!(total > 0)) return 0
  return Math.min(1, Math.max(0, done / total))
}

function reject(code: string, field: string, why: string): GateResult {
  return { ok: false, code, missing: [{ field, why }] }
}

function collect(missing: GateMissing[]): GateResult {
  return missing.length === 0 ? { ok: true, code: 'OK', missing: [] } : { ok: false, code: 'GATE_REJECTED', missing }
}

function anchorHasActivity(anchor: unknown): boolean {
  if (!anchor || typeof anchor !== 'object') return false
  const a = anchor as { time?: { steps?: unknown } | null; board?: { enabled?: unknown } | null }
  const steps = Number(a.time?.steps ?? 0)
  const boardEnabled = a.board?.enabled === true
  return steps > 0 || boardEnabled
}

function gateRequirements(task: GateTask): GateResult {
  const missing: GateMissing[] = []
  if (String(task.objective ?? '').trim().length < 8) {
    missing.push({ field: 'objective', why: '目标至少 8 个字，写清要解决什么' })
  }
  if (!String(task.acceptance ?? '').trim()) {
    missing.push({ field: 'acceptance', why: '验收标准（acceptance）不能为空' })
  }
  if (!String(task.requirements ?? '').trim()) {
    missing.push({ field: 'requirements', why: '需求（requirements）不能为空' })
  }
  return collect(missing)
}

function gatePlan(task: GateTask, context: GateContext): GateResult {
  // The requirements bar moved here: a card is born in `requirements`, so the
  // "did the human write something worth planning" check now guards the step
  // that actually costs work — entering the plan zone.
  const missing: GateMissing[] = [...(gateRequirements(task).missing ?? [])]
  if (!String(task.planSlug ?? '').trim() || !String(task.planRoot ?? '').trim()) {
    missing.push({ field: 'planSlug', why: '未指定计划目录（.agents/plans/<slug>/）' })
  }
  const cache = context.planCache
  if (!cache || cache.ok === false) {
    missing.push({ field: 'tasks.md', why: 'tasks.md 缺失或不可解析' })
  } else if (!(Number(cache.tasksTotal) > 0)) {
    missing.push({ field: 'tasks.md', why: 'tasks.md 里没有任何勾选项' })
  }
  const hasSpec = context.hasSpec === true || cache?.hasSpec === true
  if (!hasSpec) missing.push({ field: 'spec.md', why: 'spec.md 缺失' })
  return collect(missing)
}

function gateExecution(task: GateTask, context: GateContext): GateResult {
  const missing: GateMissing[] = []
  const bindings = Array.isArray(context.bindings) ? context.bindings : []
  if (bindings.length === 0) {
    missing.push({ field: 'binding', why: '执行区要求至少绑定一个会话' })
  }
  const anchors = context.anchors && typeof context.anchors === 'object' ? context.anchors : {}
  const active = bindings.some(binding => anchorHasActivity(anchors[String(binding?.sessionId ?? '')]))
  if (bindings.length > 0 && !active) {
    missing.push({ field: 'anchor', why: '绑定会话还没有 progress-union 活动（steps=0 且 board 未启用）' })
  }
  return collect(missing)
}

/** A card is plan-backed when it was imported from a codeplan plan directory. */
function isPlanCard(task: GateTask): boolean {
  return String(task?.source ?? '') === 'plan' || Boolean(String(task?.planSlug ?? '').trim())
}

function gateDone(task: GateTask, context: GateContext, options: { relaxed?: boolean } = {}): GateResult {
  const missing: GateMissing[] = []
  const warnings: GateMissing[] = []
  const actor = String(context.actor ?? 'model')
  const manual = actor === 'user'
  const relaxed = options.relaxed === true
  const note = String(context.confirm ?? '').trim()
  let downgraded = false
  if (isPlanCard(task)) {
    const cache = context.planCache
    const total = Number(cache?.tasksTotal ?? 0)
    const done = Number(cache?.tasksDone ?? 0)
    const ratio = planRatio(cache)
    if (!(total > 0)) {
      if (manual) {
        downgraded = true
        warnings.push({ field: 'tasks.md', why: '计划进度不可读，人工验收放行' })
      } else {
        missing.push({ field: 'tasks.md', why: '计划进度不可读，无法验收' })
      }
    } else if (relaxed ? ratio < DONE_PROGRESS_THRESHOLD : done !== total) {
      const why = relaxed
        ? `计划进度不足（${done}/${total} < ${Math.round(DONE_PROGRESS_THRESHOLD * 100)}%）`
        : `任务未全部勾选（${done}/${total}）`
      if (manual) {
        downgraded = true
        warnings.push({ field: 'tasks.md', why: `${why}，人工验收放行` })
      } else {
        missing.push({ field: 'tasks.md', why })
      }
    }
    const mustTotal = Number(cache?.checklistTotal ?? 0)
    const mustDone = Number(cache?.checklistDone ?? 0)
    if (mustTotal > 0 && mustDone < mustTotal) {
      const short = `Must Pass 未全部勾选（${mustDone}/${mustTotal}）`
      const left = mustTotal - mustDone
      if (mustDone / mustTotal >= DONE_CHECKLIST_THRESHOLD) {
        warnings.push({ field: 'checklist.md', why: `${short}，剩 ${left} 项按提醒处理` })
      } else if (manual) {
        downgraded = true
        warnings.push({ field: 'checklist.md', why: `${short}，人工验收放行${note ? `（${note}）` : ''}` })
      } else {
        missing.push({
          field: 'checklist.md',
          why: `${short}（需 ≥${Math.round(DONE_CHECKLIST_THRESHOLD * 100)}%）`,
        })
      }
    }
    const result = collect(missing)
    if (!result.ok) return { ...result, warnings }
    return {
      ...result,
      warnings,
      ...(relaxed || downgraded ? { relaxed: true } : {}),
    }
  }
  if (actor !== 'user') {
    missing.push({ field: 'actor', why: '手工卡只能由人验收（actor=user），模型无权推进 done' })
  }
  if (!note) {
    missing.push({ field: 'confirm', why: '人工验收需要 confirm 备注说明验收依据' })
  }
  const result = collect(missing)
  return { ...result, warnings }
}

/**
 * Hard gate for one stage transition. Pure: no I/O, no DB, no mutation.
 * @param task - card projection (needs `stage`, `source`, `objective`, `requirements`, `acceptance`, `planSlug`, `planRoot`)
 * @param target - destination stage
 * @param context - `{actor, planCache, bindings, anchors, hasSpec, confirm, force, override}`
 * @returns `{ok, code, missing, forced?}`
 */
export function checkGate(task: GateTask | null | undefined, target: string | null | undefined, context: GateContext = {}): GateResult {
  const from = String(task?.stage ?? '')
  const to = String(target ?? '')
  const actor = String(context.actor ?? 'model')
  const force = context.force === true
  if (!(STAGES as readonly string[]).includes(to)) return reject('INVALID_STAGE', 'stage', `未知阶段 ${to}`)
  if (from === to) return { ok: true, code: 'NOOP', missing: [] }
  if (!(STAGES as readonly string[]).includes(from)) return reject('INVALID_STAGE', 'stage', `未知起始阶段 ${from}`)
  // The parking zone is a side branch: it is entered from anywhere a human
  // wants to shelve work and left only back to execution.
  if (to === PARKED_STAGE) return gateParked(task, actor)
  // A human may explicitly override the completion gates after a second
  // confirmation. The normal gate still decides first: when it passes, this
  // is an ordinary completion and must not be recorded as an override.
  if (to === 'done' && context.override === true) {
    if (actor !== 'user') return reject('FORCE_HUMAN_ONLY', 'override', 'override 只能由人使用')
    const note = String(context.confirm ?? '').trim()
    if (!note) return reject('GATE_REJECTED', 'confirm', '人工覆盖完成需要填写验收备注')
    const normal = checkGate(task, 'done', { ...context, override: false })
    if (normal.ok) return normal
    return {
      ok: true,
      code: 'OVERRIDDEN',
      missing: [],
      overridden: true,
      note,
      warnings: [
        ...(normal.missing || []),
        { field: 'override', why: '人工二次确认覆盖完成门槛' },
      ],
    }
  }
  // A human closing a card is the final authority. The task and checklist
  // progress gates are advisories on this path: the move is recorded with
  // warnings, but never blocked by unfinished boxes. This covers plan,
  // execution and parked cards; models and API callers without actor=user keep
  // the strict gates above.
  if (to === 'done' && actor === 'user' && (from === 'plan' || from === 'execution' || from === PARKED_STAGE)) {
    return gateDone(task ?? {}, context, { relaxed: from === 'plan' })
  }
  if (from === PARKED_STAGE) {
    if (to !== 'execution' && !force) {
      return reject('STAGE_SKIP', 'stage', '搁置卡只能回到执行区（或由人 force）')
    }
    if (force && actor !== 'user') return reject('FORCE_HUMAN_ONLY', 'force', 'force 只能由人使用')
    return gateParkedRelease(task, from)
  }
  const delta = flowIndex(to) - flowIndex(from)
  if (delta < 0) {
    if (!force) return reject('STAGE_BACKWARD', 'stage', '不允许回退，需要由人 force')
    if (actor !== 'user') return reject('FORCE_HUMAN_ONLY', 'force', 'force 只能由人使用')
    return { ok: true, code: 'FORCED', forced: true, missing: [] }
  }
  if (delta > 1) {
    if (!force) return reject('STAGE_SKIP', 'stage', `不允许跳区（${from} → ${to}），需逐区推进或由人 force`)
    if (actor !== 'user') return reject('FORCE_HUMAN_ONLY', 'force', 'force 只能由人使用')
    return { ok: true, code: 'FORCED', forced: true, missing: [] }
  }
  switch (to as Stage) {
    case 'requirements': return gateRequirements(task ?? {})
    case 'plan': return gatePlan(task ?? {}, context)
    case 'execution': return gateExecution(task ?? {}, context)
    case 'parked': return gateParked(task, actor)
    case 'done': return gateDone(task ?? {}, context)
    default: return { ok: true, code: 'OK', missing: [] }
  }
}

/**
 * Shelving is a human decision, and it asks for nothing: the whole point is to
 * park work that should not be judged by its readiness. A model may propose it
 * (the board renders candidates) but never perform it.
 * @param task - card projection
 * @param actor - who is moving the card
 * @returns `{ok, code, missing}`
 */
export function gateParked(task: GateTask | null | undefined, actor: string | null | undefined): GateResult {
  if (String(actor) !== 'user') {
    return reject('HUMAN_ONLY', 'actor', '搁置只能由人拖入；模型只能提候选')
  }
  return { ok: true, code: 'OK', missing: [] }
}

/**
 * Leaving the parking zone for execution. Unlike a normal `plan → execution`
 * jump this is not a restart: the card already passed its gates once, so only
 * an objective is required (there has to be something to resume).
 * @param task - card projection
 * @param from - the zone the card is leaving
 * @returns `{ok, code, missing}`
 */
export function gateParkedRelease(task: GateTask | null | undefined, from: string | null | undefined): GateResult {
  if (String(from) !== PARKED_STAGE) return gateExecution(task ?? {}, {})
  const missing: GateMissing[] = []
  if (!String(task?.objective ?? '').trim()) {
    missing.push({ field: 'objective', why: '搁置卡回到执行区需要有目标（否则没有可续跑的东西）' })
  }
  return missing.length > 0 ? reject('GATE_PARKED', 'objective', '搁置卡回执行区需要目标') : { ok: true, code: 'OK', missing: [] }
}

/**
 * Whether the model may perform this transition. Manual cards stay human-owned
 * all the way to `done`; plan cards may be closed by the model once every box is
 * ticked.
 * @param task - card projection
 * @param target - destination stage
 * @param context - gate context
 * @returns `{ok, code, missing}`
 */
export function checkModelAuthority(task: GateTask | null | undefined, target: string | null | undefined, context: GateContext = {}): GateResult {
  if (String(target) !== 'done') return { ok: true, code: 'OK', missing: [] }
  // Only the model is barred; a human closes a manual card with `confirm`.
  if (String(context?.actor ?? 'model') !== 'model') return { ok: true, code: 'OK', missing: [] }
  if (isPlanCard(task ?? {})) return { ok: true, code: 'OK', missing: [] }
  return reject('HUMAN_ONLY', 'actor', '手工卡的 done 只能由人确认')
}
