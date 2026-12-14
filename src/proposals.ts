/** Frozen proposal codes. Consumers switch on these, so they never change. */
export const PROPOSAL_CODES = Object.freeze([
  'MISSING_DOD',
  'PLAN_COMPLETE_STUCK',
  'SESSION_STALE',
  'SESSION_OFFLINE',
  'READY_TO_ACCEPT',
] as const)

/** One frozen proposal code. */
export type ProposalCode = (typeof PROPOSAL_CODES)[number]

/** Severity the UI colours by. */
export type ProposalSeverity = 'info' | 'warning' | 'high'

/** One read-only suggestion. */
export interface Proposal {
  code: ProposalCode
  taskId: unknown
  severity: ProposalSeverity
  why: string
  suggest: string
}

/** The plan-cache slice `propose` reads. */
export interface ProposalPlan {
  ok?: boolean
  tasksTotal?: unknown
  tasksDone?: unknown
  checklistTotal?: unknown
  checklistDone?: unknown
}

/** The session slice `propose` reads. */
export interface ProposalSession {
  state?: string
  sessionId?: unknown
  staleMin?: unknown
}

/** A board card projection as the advice engine sees it. */
export interface ProposalTask {
  id?: unknown
  stage?: unknown
  acceptance?: unknown
  plan?: ProposalPlan | null
  sessions?: readonly unknown[] | null
}

/** The advice engine input. */
export interface ProposalInput {
  tasks?: readonly ProposalTask[] | null
}

function number(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Read-only advice engine. It consumes a board snapshot and returns suggestions;
 * it never decides, never dispatches and never imports the ledger, the database
 * or the watch state machine (`test/proposals.test.mjs` asserts that).
 *
 * @param input - `{tasks}` board card projections (with `plan` and `sessions`)
 * @returns `[{code, taskId, severity, why, suggest}]`
 */
export function propose(input: ProposalInput = {}): Proposal[] {
  const tasks: readonly ProposalTask[] = Array.isArray(input.tasks) ? input.tasks : []
  const out: Proposal[] = []
  for (const task of tasks) {
    if (!task || !task.id) continue
    const id = task.id
    const plan = task.plan && task.plan.ok ? task.plan : null
    const total = plan ? number(plan.tasksTotal) : 0
    const done = plan ? number(plan.tasksDone) : 0
    const planComplete = Boolean(plan) && total > 0 && done === total
    const checklistTotal = plan ? number(plan.checklistTotal) : 0
    const checklistDone = plan ? number(plan.checklistDone) : 0
    const mustPassDone = checklistTotal === 0 || checklistDone === checklistTotal
    const acceptance = String(task.acceptance || '').trim()
    const sessions: readonly unknown[] = Array.isArray(task.sessions) ? task.sessions : []

    if (acceptance.length === 0) {
      out.push({
        code: 'MISSING_DOD',
        taskId: id,
        severity: 'warning',
        why: '验收标准为空',
        suggest: '在卡上补 acceptance，再推进到执行区或完成区',
      })
    }
    if (task.stage === 'execution' && planComplete && mustPassDone && acceptance.length > 0) {
      out.push({
        code: 'READY_TO_ACCEPT',
        taskId: id,
        severity: 'info',
        why: '计划项与 Must Pass 已全勾选，验收标准已填',
        suggest: '人工确认后拖到完成区（模型不得代收）',
      })
    }
    if (task.stage === 'execution' && planComplete && !(mustPassDone && acceptance.length > 0)) {
      out.push({
        code: 'PLAN_COMPLETE_STUCK',
        taskId: id,
        severity: 'warning',
        why: '计划已全部勾选但卡仍停在执行区',
        suggest: '核对 Must Pass 与验收，确认后迁移',
      })
    }
    for (const raw of sessions) {
      const session = raw as ProposalSession | null | undefined
      if (session && session.state === 'stale') {
        out.push({
          code: 'SESSION_STALE',
          taskId: id,
          severity: 'info',
          why: '会话 ' + String(session.sessionId) + ' 停滞 ' + number(session.staleMin) + ' 分钟',
          suggest: '看一眼该会话是否卡住，必要时换绑',
        })
      }
      if (session && session.state === 'offline') {
        out.push({
          code: 'SESSION_OFFLINE',
          taskId: id,
          severity: 'high',
          why: '会话 ' + String(session.sessionId) + ' 离线',
          suggest: '重连该会话或解绑',
        })
      }
    }
  }
  return out
}
