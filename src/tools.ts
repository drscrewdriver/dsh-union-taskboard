import { findTaskRow, getPlanCache, readEvents, serializeTask } from './ledger.js'
import type { EventRow } from './ledger.js'
import { applyWrite, cardWithBindings } from './writes.js'
import type { WriteError, WriteResult } from './writes.js'
import type { GateResult } from './zones.js'
import { STAGES } from './schema.js'
import type { SqliteDatabase } from './db.js'
import type { CardView, LiveView } from './live.js'

/** Tool namespace. Public names are always `${TOOL_PREFIX}_${suffix}`. */
export const TOOL_PREFIX = 'union_taskboard'

/** Frozen tool suffixes (the full set is published version by version). */
export const TOOL_SUFFIXES: readonly string[] = Object.freeze(['list', 'get', 'create', 'update', 'link', 'watch'])

/** Subagents default to read-only: they may look, never assign. */
export const SUBAGENT_ALLOWED: readonly string[] = Object.freeze(['list', 'get'])

/** Public tool name for a suffix; never hand-write the prefix. */
export function publicToolName(suffix: string): string {
  return `${TOOL_PREFIX}_${suffix}`
}

/** Whether a subagent session may see this tool. */
export function subagentAllows(suffix: string): boolean {
  return SUBAGENT_ALLOWED.includes(suffix)
}

/** The step-time predicate the host may evaluate before offering a tool. */
export type ToolWhen = (context: unknown) => boolean

/** One rendered tool output part. */
export interface ToolTextPart {
  type: 'text'
  text: string
}

/** The tool description shape this repo publishes (frozen strings). */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output?: {
    schema?: unknown
    render?: (args: unknown, value: unknown) => ToolTextPart[]
  }
  execute(args?: unknown): Promise<unknown>
}

/** The host tools service slice this module touches. */
export interface HostTools {
  register: (definition: ToolDefinition, options?: { when?: ToolWhen } | undefined) => unknown
  include?: (registry: LocalToolRegistry) => unknown
}

/** A tool as the local registry stores it. */
export interface LocalTool {
  name?: string
}

/** The `AgentToolRegistry` twin `tools.include()` receives. */
export interface LocalToolRegistry {
  register(tool: LocalTool): () => void
  get(name: string, scope?: unknown): LocalTool | undefined
  getAll(scope?: unknown): LocalTool[]
  set(agent: object | ((...args: never[]) => unknown), names: string[]): void
}

/** The host-context slice the sink needs (both hooks optional in tests). */
export interface ToolContext {
  on?: (...args: unknown[]) => unknown
  effect?: (fn: () => unknown) => unknown
}

/** The registration sink one host shape maps onto. */
export interface ToolSink {
  mode: string
  register(definition: ToolDefinition, when?: ToolWhen): unknown
  bind(): void
  sync(agent: unknown, names: string[]): void
}

/** Lazy services the tools read. */
export interface ToolServices {
  db?: () => SqliteDatabase | null
  live?: () => LiveView | null
  waitFor?: (cursor: number, timeoutMs: number) => Promise<unknown>
  notifyWrite?: (verb: string) => void
  config?: () => { allowModelStageMove?: boolean } & Record<string, unknown>
}

export interface RegisterToolsOptions {
  tools?: HostTools | null
  services?: ToolServices
  ctx?: ToolContext
  log?: (...args: unknown[]) => void
}

export interface ToolErrorResult {
  ok: false
  error: { code: string; message: string; allowed?: string[]; missing?: unknown[] }
  [field: string]: unknown
}

/** One row the list tool emits. */
export interface CompactCard {
  code: unknown
  id: unknown
  title: unknown
  stage: unknown
  source: unknown
  revision: unknown
  plan: {
    slug: unknown
    tasksDone: unknown
    tasksTotal: unknown
    currentPhase: unknown
    mustPass: { done: unknown; total: unknown }
    nextItems: unknown
    ok: unknown
  } | null
  sessionPercent: unknown
  updatedAt: unknown
}

export interface ToolCardLike {
  code?: unknown
  id?: unknown
  title?: unknown
  stage?: unknown
  source?: unknown
  revision?: unknown
  plan?: {
    planSlug?: unknown
    tasksDone?: unknown
    tasksTotal?: unknown
    currentPhase?: unknown
    checklistDone?: unknown
    checklistTotal?: unknown
    nextItems?: unknown
    ok?: unknown
  } | null
  sessionPercent?: unknown
  updatedAt?: unknown
}

export interface ListArgs {
  stage?: unknown
  limit?: unknown
}

export interface UpdateArgs {
  id?: unknown
  revision?: unknown
  title?: unknown
  objective?: unknown
  requirements?: unknown
  acceptance?: unknown
  stage?: unknown
  confirm?: unknown
}

export interface LinkArgs {
  id?: unknown
  sessionId?: unknown
  sessionTitle?: unknown
  action?: unknown
}

export interface WatchArgs {
  cursor?: unknown
  timeoutMs?: unknown
  limit?: unknown
}

/** Return shape of the write-shaped tools (they forward `WriteResult` on failure). */
export interface ToolWriteResult {
  ok: boolean
  error?: WriteError | null
  gate?: GateResult | null
  task?: unknown
  binding?: unknown
  existed?: boolean
  removed?: boolean
  changed?: unknown
  cursor?: unknown
  missing?: unknown
  stage?: unknown
  bindings?: unknown
  events?: unknown
  timedOut?: boolean
}

/**
 * Does the function declare a second parameter?
 *
 * `register.length` alone cannot answer this: the 0.2.2 line declares
 * `register(definition, options = {})`, and a default value keeps `.length` at
 * 1 — exactly like the genuinely single-argument `register(definition)` of
 * 0.2.1 and earlier. Only the parameter list distinguishes them.
 * @param fn - the host method
 * @returns true when a second parameter is declared
 */
function declaresSecondParameter(fn: { length: number }): boolean {
  if (fn.length >= 2) return true
  let source = ''
  try {
    source = Function.prototype.toString.call(fn)
  } catch {
    return false
  }
  const open = source.indexOf('(')
  if (open < 0) return false
  // Only trust this list when the text starts like a function name, `function`, or `(`:
  // `def => f(a, b)` has its parentheses inside the body.
  const head = source.slice(0, open).replace(/\s+/g, '')
  if (head !== '' && head !== 'register' && !/^(?:async)?function[\w$]*$/.test(head)) return false
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index).includes(',')
    }
  }
  return false
}

/**
 * Host shape probe: does `tools.register(def, {when})` take a second argument?
 *
 * `include` presence is checked first because 0.2.3-alpha.3 both added it and
 * deleted `ToolRegistrationOptions`; reading it first keeps a host that has
 * both (a transition build) on the registry line.
 * @param tools - host tools service
 * @returns true on the 0.2.2 line
 */
export function hostSupportsWhen(tools: HostTools | null | undefined): boolean {
  if (!tools || typeof tools.register !== 'function') return false
  if (typeof tools.include === 'function') return false
  return declaresSecondParameter(tools.register)
}

/**
 * Host shape probe: does `tools.include(registry)` exist (0.2.3-alpha.3+)?
 *
 * Mutually exclusive with {@link hostSupportsWhen} by tag: the rc.1 `register`
 * takes one argument and the second-argument options are silently ignored, so
 * a `when` written for the old line would register the tool for every agent.
 * @param tools - host tools service
 * @returns true on the registry line
 */
export function hostScopedRegistries(tools: HostTools | null | undefined): boolean {
  if (!tools || typeof tools.register !== 'function') return false
  return typeof tools.include === 'function'
}

/** Tool names one agent may see, derived from the same facts as {@link toolWhen}. */
export function visibleNames(agent: unknown): string[] {
  let origin: unknown
  try {
    const typed = agent as { session?: { header?: { origin?: unknown } } } | null
    origin = typed && typed.session && typed.session.header ? typed.session.header.origin : undefined
  } catch {
    origin = undefined
  }
  if (origin === 'subagent') return TOOL_SUFFIXES.filter(subagentAllows).map(publicToolName)
  return TOOL_SUFFIXES.map(publicToolName)
}

/**
 * Minimal `AgentToolRegistry` twin: `set(agent, names)` accepts only registered
 * names (same message as the host), `get/getAll` narrow per agent, and an
 * unscoped read lists everything so `include()` can publish the catalog.
 * @returns registry usable as the argument of `tools.include()`
 */
export function createLocalRegistry(): LocalToolRegistry {
  const entries: LocalTool[] = []
  const byName = new Map<string, LocalTool>()
  const added = new WeakMap<object, Set<string>>()
  const nameOf = (tool: LocalTool | null | undefined): string => String(tool && tool.name !== undefined ? tool.name : '')
  return {
    register(tool: LocalTool): () => void {
      const name = nameOf(tool)
      if (name === '') throw new Error('tool without a name cannot be registered')
      if (byName.has(name)) throw new Error(`tool "${name}" is already registered`)
      entries.push(tool)
      byName.set(name, tool)
      return () => {
        const index = entries.indexOf(tool)
        if (index >= 0) entries.splice(index, 1)
        byName.delete(name)
      }
    },
    get(name: string, scope?: unknown): LocalTool | undefined {
      if (scope !== undefined && scope !== null
        && (typeof scope === 'object' || typeof scope === 'function')
        && !(added.get(scope as object) || new Set<string>()).has(name)) return undefined
      return byName.get(name)
    },
    getAll(scope?: unknown): LocalTool[] {
      if (scope === undefined || scope === null) return entries.slice()
      const names = (typeof scope === 'object' || typeof scope === 'function') ? added.get(scope as object) : undefined
      return names === undefined ? [] : entries.filter((tool) => names.has(String(tool.name)))
    },
    set(agent: object | ((...args: never[]) => unknown), names: string[]): void {
      if (agent === null || (typeof agent !== 'object' && typeof agent !== 'function')) {
        throw new Error('cannot add tools to a non-object agent')
      }
      const unknown = names.filter((name) => !byName.has(name))
      if (unknown.length > 0) {
        throw new Error(`cannot add unregistered tool${unknown.length > 1 ? 's' : ''} ${unknown.map((name) => `"${name}"`).join(', ')} to an Agent`)
      }
      added.set(agent as object, new Set(names))
    },
  }
}

/**
 * Subscribe to `agent/created` with the probe order this repo already trusts:
 * the 3-argument `(event, listener, options)` form first — the listener slot
 * must really be a function, because on 0.2.x an object there is wrapped in a
 * Proxy without throwing and only explodes later inside `Reflect.apply`.
 * @param ctx - host context
 * @param handler - listener
 * @returns unsubscribe
 */
function subscribeAgentCreated(ctx: ToolContext | null | undefined, handler: (payload: unknown) => void): () => void {
  const on = ctx && ctx.on
  if (typeof on !== 'function') return () => {}
  const attempts: Array<() => unknown> = [
    () => on.call(ctx, 'agent/created', handler, {}),
    () => on.call(ctx, 'agent/created', handler),
  ]
  for (const attempt of attempts) {
    try {
      const off = attempt()
      return typeof off === 'function' ? (off as () => void) : () => {}
    } catch {
      // try the next overload
    }
  }
  return () => {}
}

/**
 * Build the registration sink for one host shape.
 *
 * A `when` line keeps the per-step predicate; the registry line registers into
 * a local `AgentToolRegistry`, includes it once, and narrows per agent on
 * `agent/created`. A host with neither is `legacy`: it gets a plain single
 * argument registration and no narrowing (the pre-0.2.2 status quo).
 * @param ctx - host context (`effect`, `on`); may be undefined in unit tests
 * @param tools - host tools service
 * @param log - `(level, ...args)` logger
 * @returns `{ mode, register(def, when), bind(), sync(agent, names) }`
 */
export function createToolSink(
  ctx: ToolContext | null | undefined,
  tools: HostTools,
  log: (...args: unknown[]) => void = () => {},
): ToolSink {
  const canWhen = hostSupportsWhen(tools)
  const canRegistry = hostScopedRegistries(tools)
  const call = (def: ToolDefinition, options?: { when?: ToolWhen }): unknown => tools.register(def, options)
  if (canWhen) {
    return { mode: 'when', register: (def, when) => call(def, when ? { when } : undefined), bind: () => {}, sync: () => {} }
  }
  if (!canRegistry) {
    return { mode: 'legacy', register: (def) => call(def, undefined), bind: () => {}, sync: () => {} }
  }
  const registry = createLocalRegistry()
  const full = new WeakSet<object>()
  const setOne = (agent: unknown, names: string[]): void => {
    if (agent === null || typeof agent !== 'object') return
    if (full.has(agent)) return
    try {
      registry.set(agent, names)
    } catch (error) {
      full.add(agent)
      log('warn', '工具注册表拒绝了某个 agent 的工具集，该 agent 保持全量可见（fail-open）', error)
    }
  }
  return {
    mode: 'registry',
    register: (def) => registry.register(def),
    bind(): void {
      const include = tools.include
      if (typeof include === 'function') {
        const dispose = include.call(tools, registry)
        if (ctx && typeof ctx.effect === 'function') ctx.effect(() => dispose)
      }
      const off = subscribeAgentCreated(ctx, (payload) => {
        const agent = payload && (payload as { agent?: unknown }).agent
        if (agent !== undefined) setOne(agent, visibleNames(agent))
      })
      if (ctx && typeof ctx.effect === 'function') ctx.effect(() => off)
    },
    sync: (agent, names) => setOne(agent, names),
  }
}

/**
 * Build the step-time availability predicate for one tool. Fail-open by design:
 * a predicate exception must never hide the tool, because a hidden tool looks
 * like a missing feature to the model.
 * @param suffix - tool suffix
 * @returns `when` predicate
 */
export function toolWhen(suffix: string): ToolWhen {
  return (context: unknown): boolean => {
    try {
      const typed = context as { agent?: { session?: { header?: { origin?: unknown } } } } | null
      const origin = typed && typed.agent && typed.agent.session && typed.agent.session.header
        ? typed.agent.session.header.origin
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

/** Long-poll ceiling for `union_taskboard_watch` (25 s, per the plan). */
const WATCH_CAP_MS = 25_000

function compactCard(task: ToolCardLike): CompactCard {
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

function unavailable(): ToolErrorResult {
  return { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: 'node:sqlite 不可用，账本无法打开；看板处于降级态' } }
}

function renderText(_args: unknown, value: unknown): ToolTextPart[] {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/**
 * Register the model-facing tools.
 * @param options - `{tools, services, ctx, log}` where `services` exposes `db()`, `live()`
 * @returns dispose function
 */
export function registerTools(options: RegisterToolsOptions = {}): () => void {
  const tools = options.tools || null
  const services: ToolServices = options.services || {}
  const log = typeof options.log === 'function' ? options.log : () => {}
  if (!tools || typeof tools.register !== 'function') return () => {}
  const disposers: unknown[] = []
  const sink = createToolSink(options.ctx, tools, log)

  disposers.push(sink.register({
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
    async execute(rawArgs: unknown = {}): Promise<unknown> {
      const args = (rawArgs ?? {}) as ListArgs
      const db = services.db ? services.db() : null
      const live = services.live ? services.live() : null
      if (!db || !live) return unavailable()
      const stage = args.stage === undefined || args.stage === null || args.stage === '' ? null : String(args.stage)
      if (stage !== null && !(STAGES as readonly string[]).includes(stage)) {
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
  }, toolWhen('list')))

  disposers.push(sink.register({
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
    async execute(rawArgs: unknown = {}): Promise<unknown> {
      const args = (rawArgs ?? {}) as { id?: unknown }
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const row = findTaskRow(db, args.id)
      if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: `找不到卡 ${String(args.id)}` } }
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
  }, toolWhen('get')))

  disposers.push(sink.register({
    name: publicToolName('create'),
    description: '在大任务板建卡（总是落在概念区，来源=手工）。计划卡由扫描 .agents/plans 自动建，不用这个工具。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: '卡标题（必填）' },
        objective: { type: 'string', description: '目标：要解决什么问题（至少 8 个字才能进需求区）' },
        requirements: { type: 'string', description: '需求边界' },
        acceptance: { type: 'string', description: '验收标准' },
        workspace: { type: 'string', description: '相关工作区绝对路径' },
      },
      required: ['title'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, task: { type: 'object', additionalProperties: true } } },
      render: renderText,
    },
    async execute(rawArgs: unknown = {}): Promise<unknown> {
      const args = (rawArgs ?? {}) as Record<string, unknown>
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const result = applyWrite(db, 'create', { ...args, actor: 'model' })
      if (!result.ok) return result
      if (services.notifyWrite) services.notifyWrite('create')
      const createdId = (result.task as { id?: unknown } | null | undefined)?.id
      return { ok: true, task: compactCard(serializeTask(findTaskRow(db, createdId)) ?? {}), cursor: result.cursor }
    },
  }, toolWhen('create')))

  disposers.push(sink.register({
    name: publicToolName('update'),
    description: '改卡字段或推进分区。推进要过五区硬门槛，被拒时返回 missing[] 并保持卡不动；手工卡的 done 只能由人确认。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '卡的 id 或可读编号（UT-1）' },
        revision: { type: 'integer', description: '乐观并发：不匹配返回 CONFLICT 且不改任何列' },
        title: { type: 'string' },
        objective: { type: 'string' },
        requirements: { type: 'string' },
        acceptance: { type: 'string' },
        stage: { type: 'string', enum: [...STAGES], description: '目标分区；给定时走门槛检查' },
        confirm: { type: 'string', description: '人工验收备注（阶段=done 时由人填写依据）' },
      },
      required: ['id'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, task: { type: 'object', additionalProperties: true }, missing: { type: 'array', items: { type: 'object', additionalProperties: true } } } },
      render: renderText,
    },
    async execute(rawArgs: unknown = {}): Promise<ToolWriteResult> {
      const args = (rawArgs ?? {}) as UpdateArgs
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const row = findTaskRow(db, args.id)
      if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '找不到卡 ' + String(args.id) } }
      const cfg = services.config ? services.config() : {}
      if (args.stage !== undefined && cfg && cfg.allowModelStageMove === false) {
        return { ok: false, error: { code: 'MODEL_MOVE_DISABLED', message: '设置里关闭了模型推进；请由人在看板上拖动' } }
      }
      if (args.stage !== undefined) {
        const result: WriteResult = applyWrite(db, 'stage', {
          id: row.id,
          to: String(args.stage),
          actor: 'model',
          confirm: args.confirm,
          revisionNote: undefined,
        })
        if (!result.ok) {
          return {
            ok: false,
            error: result.error,
            missing: (result.gate && result.gate.missing) || (result.error && result.error.missing) || [],
            stage: row.stage,
          }
        }
        if (services.notifyWrite) services.notifyWrite('stage')
        return { ok: true, task: compactCard(serializeTask(findTaskRow(db, row.id)) ?? {}), cursor: result.cursor }
      }
      const patched: WriteResult = applyWrite(db, 'update', {
        id: row.id,
        expectedRevision: args.revision,
        actor: 'model',
        title: args.title,
        objective: args.objective,
        requirements: args.requirements,
        acceptance: args.acceptance,
      })
      if (!patched.ok) return patched
      if (services.notifyWrite) services.notifyWrite('update')
      return { ok: true, task: compactCard(serializeTask(findTaskRow(db, row.id)) ?? {}), changed: patched.changed, cursor: patched.cursor }
    },
  }, toolWhen('update')))

  disposers.push(sink.register({
    name: publicToolName('link'),
    description: '把会话绑定到卡（或解绑）。执行区门槛要求至少一条绑定且有 progress-union 活动。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '卡的 id 或可读编号（UT-1）' },
        sessionId: { type: 'string', description: '会话 id' },
        sessionTitle: { type: 'string', description: '会话标题（展示用）' },
        action: { type: 'string', enum: ['bind', 'unbind'], description: '默认 bind' },
      },
      required: ['id', 'sessionId'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, binding: { type: 'object', additionalProperties: true } } },
      render: renderText,
    },
    async execute(rawArgs: unknown = {}): Promise<ToolWriteResult> {
      const args = (rawArgs ?? {}) as LinkArgs
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const verb = String(args.action || 'bind')
      const result: WriteResult = applyWrite(db, verb === 'unbind' ? 'unbind' : 'bind', {
        id: args.id,
        sessionId: args.sessionId,
        sessionTitle: args.sessionTitle,
        actor: 'model',
      })
      if (!result.ok) return result
      if (services.notifyWrite) services.notifyWrite(verb)
      const task = cardWithBindings(db, args.id)
      return { ok: true, binding: result.binding ?? null, existed: result.existed === true, removed: result.removed === true, bindings: task ? task.bindings : [], cursor: result.cursor }
    },
  }, toolWhen('link')))

  disposers.push(sink.register({
    name: publicToolName('watch'),
    description: '只读长轮询：等到 cursor 之后有新事件或超时（上限 25s）就返回。本插件不是 watcher，不派发任何动作。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        cursor: { type: 'integer', minimum: 0, description: '上次看到的游标（默认 0）' },
        timeoutMs: { type: 'integer', minimum: 0, maximum: WATCH_CAP_MS, description: '最长等待毫秒（默认 25000，上限 25000）' },
        limit: { type: 'integer', minimum: 1, maximum: LIMIT_MAX, description: '一次最多返回多少事件（默认 50）' },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { ok: { type: 'boolean' }, cursor: { type: 'number' }, events: { type: 'array', items: { type: 'object', additionalProperties: true } } } },
      render: renderText,
    },
    async execute(rawArgs: unknown = {}): Promise<ToolWriteResult> {
      const args = (rawArgs ?? {}) as WatchArgs
      const db = services.db ? services.db() : null
      if (!db) return unavailable()
      const since = Math.max(0, Number(args.cursor) || 0)
      const limit = Math.min(LIMIT_MAX, Math.max(1, Number(args.limit) || 50))
      const requested = args.timeoutMs === undefined || args.timeoutMs === null ? WATCH_CAP_MS : Number(args.timeoutMs)
      const timeout = Math.min(WATCH_CAP_MS, Math.max(0, Number.isFinite(requested) ? requested : WATCH_CAP_MS))
      const waitFor = services.waitFor
      const deadline = Date.now() + timeout
      for (;;) {
        const events: EventRow[] = readEvents(db, { since, limit })
        if (events.length > 0) {
          return { ok: true, cursor: events[events.length - 1].cursor, events, timedOut: false }
        }
        const remaining = deadline - Date.now()
        if (remaining <= 0) return { ok: true, cursor: since, events: [], timedOut: true }
        if (typeof waitFor !== 'function') {
          await new Promise<void>(resolve => setTimeout(resolve, Math.min(250, remaining)))
          continue
        }
        await waitFor(since, remaining)
      }
    },
  }, toolWhen('watch')))

  // Registry line: publish the catalog and narrow per agent on `agent/created`.
  try {
    sink.bind()
  } catch (error) {
    log('warn', '工具注册表接入失败（工具已注册但收窄可能失效）', error)
  }

  return () => {
    const pending = disposers.splice(0, disposers.length)
    for (const dispose of pending) {
      try { (dispose as (() => void) | undefined)?.() } catch { /* a disposed registry is already gone */ }
    }
  }
}
