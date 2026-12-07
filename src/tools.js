import { findTaskRow, getPlanCache, readEvents, serializeTask } from './ledger.js'
import { STAGES } from './schema.js'

/** Tool namespace. Public names are always `${TOOL_PREFIX}_${suffix}`. */
export const TOOL_PREFIX = 'union_taskboard'

/** Frozen tool suffixes (the full set is published version by version). */
export const TOOL_SUFFIXES = Object.freeze(['list', 'get', 'create', 'update', 'link', 'watch'])

/** Subagents default to read-only: they may look, never assign. */
export const SUBAGENT_ALLOWED = Object.freeze(['list', 'get'])

/** Public tool name for a suffix; never hand-write the prefix. */
export function publicToolName(suffix) {
  return `${TOOL_PREFIX}_${suffix}`
}

/** Whether a subagent session may see this tool. */
export function subagentAllows(suffix) {
  return SUBAGENT_ALLOWED.includes(suffix)
}

/**
 * Build the step-time availability predicate for one tool. Fail-open by design:
 * a predicate exception must never hide the tool, because a hidden tool looks
 * like a missing feature to the model.
 * @param suffix - tool suffix
 * @returns `when` predicate
 */
export function toolWhen(suffix) {
  return (context) => {
    try {
      const origin = context && context.agent && context.agent.session && context.agent.session.header
        ? context.agent.session.header.origin
        : undefined
      if (origin === 'subagent') return subagentAllows(suffix)
      return true
    } catch {
      return true
    }
  }
}

const LIMIT_DEFAULT = 20
const LIMIT_MAX = 200

function compactCard(task) {
  return {
    code: task.code,
    id: task.id,
    title: task.title,
    stage: task.stage,
    source: task.source,
    revision: task.revision,
    plan: task.plan
      ? {
          slug: task.plan.planSlug,
          tasksDone: task.plan.tasksDone,
          tasksTotal: task.plan.tasksTotal,
          currentPhase: task.plan.currentPhase,
          mustPass: { done: task.plan.checklistDone, total: task.plan.checklistTotal },
          nextItems: task.plan.nextItems,
          ok: task.plan.ok,
        }
      : null,
    sessionPercent: task.sessionPercent,
    updatedAt: task.updatedAt,
  }
}

function unavailable() {
  return { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: 'node:sqlite 不可用，账本无法打开；看板处于降级态' } }
}

function renderText(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/**
 * Register the model-facing tools.
 * @param options - `{tools, services}` where `services` exposes `db()`, `live()`
 * @returns dispose function
 */
export function registerTools(options = {}) {
  const tools = options.tools
  const services = options.services || {}
  if (!tools || typeof tools.register !== 'function') return () => {}
  const disposers = []

  disposers.push(tools.register({
    name: publicToolName('list'),
    description: '列出大任务板的卡（按区过滤）。卡上有计划进度（tasks.md 勾选 x/y）与会话子进度；本插件只监看不派发。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        stage: { type: 'string', enum: [...STAGES], description: '只返回该区的卡；省略返回全部' },
        limit: { type: 'integer', minimum: 1, maximum: LIMIT_MAX, description: '最多返回多少张卡（默认 20）' },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, viewRev: { type: 'number' }, tasks: { type: 'array', items: { type: 'object', additionalProperties: true } } } },
      render: renderText,
    },
    async execute(args = {}) {
      const db = services.db ? services.db() : null
      const live = services.live ? services.live() : null
      if (!db || !live) return unavailable()
      const stage = args.stage === undefined || args.stage === null || args.stage === '' ? null : String(args.stage)
      if (stage !== null && !STAGES.includes(stage)) {
        return { ok: false, error: { code: 'INVALID_STAGE', message: `未知阶段 ${stage}`, allowed: [...STAGES] } }
      }
      const limit = Math.min(LIMIT_MAX, Math.max(1, Number(args.limit) || LIMIT_DEFAULT))
      const view = live.state({ includeEvents: false })
      const cards = view.tasks.filter(task => stage === null || task.stage === stage)
      return {
        ok: true,
        viewRev: view.viewRev,
        cursor: view.cursor,
        counts: view.counts,
        total: cards.length,
        tasks: cards.slice(0, limit).map(compactCard),
        truncated: cards.length > limit,
      }
    },
  }, { when: toolWhen('list') }))

  disposers.push(tools.register({
    name: publicToolName('get'),
    description: '读一张大任务卡：目标/需求/验收、计划进度、绑定的会话与最近事件。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '卡的 id 或可读编号（UT-1）' },
      },
      required: ['id'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, task: { type: 'object', additionalProperties: true } } },
      render: renderText,
    },
    async execute(args = {}) {
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const row = findTaskRow(db, args.id)
      if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: `找不到卡 ${args.id}` } }
      const task = serializeTask(row)
      const bindings = db.prepare('SELECT * FROM binding WHERE task_id = ? ORDER BY bound_at ASC').all(row.id)
      const events = readEvents(db, { since: 0, limit: 500 })
        .filter(event => event.taskId === row.id)
        .slice(-20)
      return {
        ok: true,
        task: {
          ...task,
          plan: getPlanCache(db, row.id),
          bindings: bindings.map(binding => ({ sessionId: binding.session_id, sessionTitle: binding.session_title, boundAt: Number(binding.bound_at) })),
          events,
        },
      }
    },
  }, { when: toolWhen('get') }))

  return () => {
    const pending = disposers.splice(0, disposers.length)
    for (const dispose of pending) {
      try { dispose?.() } catch { /* a disposed registry is already gone */ }
    }
  }
}
