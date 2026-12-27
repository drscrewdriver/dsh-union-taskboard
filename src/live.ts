import { bindingsByTask, getPlanCache, listTasks, maxCursor, readEvents } from './ledger.js'
import type { BindingView, EventRow, PlanCacheView, TaskView } from './ledger.js'
import type { SqliteDatabase } from './db.js'
import { STAGES } from './schema.js'
import { classifySession } from './watch-states.js'
import type { SessionState } from './watch-states.js'
import { runningSessions } from './sessions.js'

/** A card projection as the live view reads it. */
export interface LiveCard {
  id: string
  title?: string | null
  stage?: string | null
  planSlug?: string | null
  archivedAt?: number | null
  bindings?: Array<BindingView | null> | null
  [field: string]: unknown
}

/** One pending question, as the board renders it. */
export interface AskView {
  kind: string
  count: number
  question: string
  header: string
  callId: string
}

export interface AskMeta {
  mode: string
  source: string
}

export interface AskSummary {
  mode: string
  source: string
  count: number
  questions: number
  sessions: Array<AskView & { sessionId: string }>
}

/** The slack slice of a progress-union anchor the live view reads. */
export interface LiveAnchor {
  board?: {
    summary?: {
      percent?: number | string | null
      done?: number | string | null
      total?: number | string | null
      inFlight?: number | string | null
    } | null
    enabled?: boolean
    inFlight?: unknown[]
    segment?: { objective?: string | null } | null
  } | null
  time?: {
    staleMin?: number | string | null
    etaMin?: number | string | null
    todoDone?: number | string | null
    todoTotal?: number | string | null
  } | null
  planSlug?: string | null
}

/** Anchors keyed by session id: a Map, a plain object, or nothing. */
export type AnchorStore = ReadonlyMap<string, unknown> | Record<string, unknown> | null | undefined

/** One bound session's sub-progress. */
export interface SessionProgress {
  sessionId: string
  title: string
  absent: boolean
  percent: number | null
  done: number
  total: number
  inFlight: number
  staleMin: number | null
  etaMin: number | null
  state: SessionState
}

/** Aggregate of one card's bound sessions. */
export interface AggregateResult {
  sessions: SessionProgress[]
  anchorState: SessionState | null
  sessionPercent: number | null
  worstStaleMin: number | null
  absent: boolean
}

/** Card view the board renders: the row plus its plan/sub-progress sections. */
export interface CardView extends LiveCard {
  plan: PlanCacheView | null
  bindings: Array<BindingView | null>
  ask: unknown
  sessions: SessionProgress[]
  sessionPercent: number | null
  worstStaleMin: number | null
  anchorAbsent: boolean
  anchorState: SessionState | null
  archived: boolean
}

/** One row of the live execution/parked lanes. */
export interface LaneRow {
  sessionId: string
  percent: number
  done: number
  total: number
  todoDone: number
  todoTotal: number
  staleMin: number
  etaMin: number | string | null
  state: string
  objective: string
  step: string
  doing: number
  blocked: number
  items: unknown[]
  planSlug: string
  planTitle: string
  ask: AskView | null
  cardId: string | null
  bound: boolean
  stage: string | null
}

/** The census row shape the live view keeps (superset of the header reading). */
export interface CensusRow {
  sessionId: string
  percent: number
  done: number
  total: number
  todoDone: number
  todoTotal: number
  staleMin: number
  etaMin: number | string | null
  state: string
  doing?: number
  blocked?: number
  items?: unknown[]
  plan: boolean
  planSlug: string
  objective: string
  step: string
}

/** The config slice the view reads. */
export interface LiveConfig {
  maxCards?: number
  streamThrottleMs?: number
}

export interface ConfigReaderLike {
  get?: () => LiveConfig
}

export interface LiveViewOptions {
  db: SqliteDatabase
  configReader?: ConfigReaderLike | null
  now?: () => number
  anchorClient?: unknown
}

export interface LiveSnapshot {
  viewRev: number
  cursor: number
  tasks: CardView[]
  counts: Record<string, number>
  generatedAt: number
}

export interface LiveStateParams {
  cursor?: number | string | null
  limit?: number | string | null
  capability?: unknown
  includeEvents?: boolean
}

export interface LiveStatePayload {
  ok: true
  viewRev: number
  cursor: number
  tasks: CardView[]
  counts: Record<string, number>
  execution: { sessions: LaneRow[]; stalled: LaneRow[] }
  parked: { stalled: LaneRow[] }
  stages: { byStage: Record<string, LiveCard[]>; relocated: unknown[] }
  asks: AskSummary
  events: EventRow[]
  generatedAt: number
  capability: unknown
  limits: { maxCards: number | undefined; streamThrottleMs: number | undefined }
}

export interface SessionSummaryPayload {
  mode: string
  total: number
  sessions: unknown[]
  running: unknown[]
}

/** Everything an ask read needs to look one session up. */
export interface AskLookup {
  get?: (sessionId: string) => AskView | null | undefined
}

export interface LiveView {
  readonly viewRev: number
  config(): LiveConfig
  snapshot(): LiveSnapshot
  bump(): number
  state(params?: LiveStateParams): LiveStatePayload
  setAnchors(next: AnchorStore): number
  setCensus(rows: unknown): number
  setAsks(rows: unknown, meta?: AskMeta | null): number
  askSummary(): AskSummary
  askCandidates(): string[]
  sessionSummary(mode?: string, tasks?: LiveCard[] | null): SessionSummaryPayload
  executionLane(tasks?: LiveCard[] | null): { sessions: LaneRow[]; stalled: LaneRow[]; parked: LaneRow[] }
  stageBuckets(tasks: unknown, lane: unknown): { byStage: Record<string, LiveCard[]>; relocated: unknown[] }
  readonly anchorCount: number
}

/** The anchor-client slice the poller uses. */
export interface PollerAnchorClient {
  mode?: string
  list?: () => Promise<Array<{ sessionId: string; anchor: unknown }>>
  get?: (sessionId: string) => Promise<unknown>
  subscribe?: (handler: () => void, sessionId: string) => unknown
}

export interface ProgressPollerOptions {
  db?: SqliteDatabase | null
  anchorClient?: PollerAnchorClient | null
  onAnchors?: (anchors: Map<string, unknown>) => void
  intervalMs?: number | string | null
  setIntervalImpl?: typeof setInterval
  clearIntervalImpl?: typeof clearInterval
}

export interface PollerReport {
  targets: number
  polled: boolean
  anchors: number
  degraded?: boolean
}

export interface PollerTimers {
  ticks: number
  started: number
  cleared: number
  subscribed: number
  unsubscribed: number
}

export interface ProgressPoller {
  targets(): Array<{ taskId: string; sessionId: string }>
  refresh(): Promise<PollerReport>
  start(): ReturnType<typeof setInterval> | null
  stop(): void
  dispose(): void
  setAnchorClient(next: PollerAnchorClient | null | undefined): PollerAnchorClient | null
  timers: PollerTimers
  readonly active: boolean
  readonly mode: string
}

function countByStage(tasks: readonly LiveCard[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(STAGES.map(stage => [stage, 0]))
  for (const task of tasks) counts[String(task.stage)] = (counts[String(task.stage)] ?? 0) + 1
  return counts
}

function number(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function readAnchor(anchors: AnchorStore, sessionId: string): unknown {
  if (anchors instanceof Map) return anchors.get(sessionId) ?? null
  if (anchors && typeof anchors === 'object') return (anchors as Record<string, unknown>)[sessionId] ?? null
  return null
}

/**
 * Sub-progress of one card, aggregated from the anchors of its bound sessions.
 * Pure: no I/O, no ledger access. Missing anchors degrade to an `absent` flag,
 * they never throw.
 *
 * @param task - card projection (unused except for identity, kept for symmetry)
 * @param bindings - bindings of that card
 * @param anchors - `Map`/`object` of sessionId → progress-union anchor
 * @returns `{sessions, sessionPercent, worstStaleMin, absent}`
 */
export function aggregateProgress(
  task: LiveCard | null | undefined,
  bindings: Array<BindingView | null> | null | undefined,
  anchors: AnchorStore,
): AggregateResult {
  void task
  const list: SessionProgress[] = []
  for (const binding of Array.isArray(bindings) ? bindings : []) {
    const sessionId = String(binding?.sessionId ?? '')
    const anchor = readAnchor(anchors, sessionId) as LiveAnchor | null
    if (!anchor) {
      list.push({
        sessionId,
        title: binding?.sessionTitle || sessionId,
        absent: true,
        percent: null,
        done: 0,
        total: 0,
        inFlight: 0,
        staleMin: null,
        etaMin: null,
        state: 'offline',
      })
      continue
    }
    const summary = (anchor.board && anchor.board.summary) || {}
    const time = anchor.time || {}
    list.push({
      sessionId,
      title: binding?.sessionTitle || sessionId,
      absent: false,
      state: classifySession(anchor),
      percent: number(summary.percent),
      done: number(summary.done),
      total: number(summary.total),
      inFlight: number(summary.inFlight),
      staleMin: number(time.staleMin),
      etaMin: time.etaMin === undefined || time.etaMin === null ? null : number(time.etaMin),
    })
  }
  const present = list.filter(session => !session.absent)
  const states = new Set(list.map(session => session.state))
  const anchorState: SessionState | null = list.length === 0
    ? null
    : states.has('offline')
      ? 'offline'
      : states.has('stale')
        ? 'stale'
        : states.has('running')
          ? 'running'
          : 'finished'
  return {
    sessions: list,
    anchorState,
    sessionPercent: present.length === 0
      ? (list.length === 0 ? null : 0)
      : Math.round(present.reduce((sum, session) => sum + number(session.percent), 0) / present.length),
    worstStaleMin: present.length === 0 ? null : Math.max(...present.map(session => number(session.staleMin))),
    absent: list.length > 0 && present.length === 0,
  }
}

/**
 * Project one card for the board. Plan progress comes from `plan_cache`; session
 * sub-progress is aggregated from the anchors (in memory only, never stored).
 * @param db - open DatabaseSync
 * @param task - card projection
 * @param bindings - bindings of that card
 * @param anchors - sessionId → anchor map
 * @returns card view
 */
export function buildCard(
  db: SqliteDatabase,
  task: LiveCard,
  bindings: Array<BindingView | null>,
  anchors: AnchorStore,
  asks: AskLookup | null = null,
): CardView {
  const plan = getPlanCache(db, task.id)
  const progress = aggregateProgress(task, bindings, anchors)
  /* The first bound session that is waiting on a human; a card with three bound
     sessions but no question must not be marked as waiting. */
  const ask = Array.isArray(bindings)
    ? bindings.map(binding => asks && typeof asks.get === 'function' ? asks.get(String(binding?.sessionId || '')) : null).find(Boolean) || null
    : null
  return {
    ...task,
    plan,
    bindings,
    ask,
    sessions: progress.sessions,
    sessionPercent: progress.sessionPercent,
    worstStaleMin: progress.worstStaleMin,
    anchorAbsent: progress.absent,
    anchorState: progress.anchorState,
    archived: Number(task.archivedAt || 0) > 0,
  }
}

/**
 * In-memory view of the whole board. `viewRev` bumps on every ledger write and
 * on every anchor notification; it is the only ordering signal SSE clients need.
 * @param options - `{db, configReader, now?, anchorClient?}`
 * @returns live view API
 */
export function createLiveView(options: LiveViewOptions): LiveView {
  const db = options.db
  const configReader = options.configReader || null
  const now = options.now || Date.now
  const anchors = new Map<string, unknown>()
  const asks = new Map<string, AskView>()
  let asksMeta: AskMeta = { mode: 'absent', source: 'absent' }
  let census: CensusRow[] = []
  let viewRev = 1

  function config(): LiveConfig {
    return configReader && typeof configReader.get === 'function' ? configReader.get() : { maxCards: 500 }
  }

  /** Replace the anchor snapshot (in memory only). */
  function setAnchors(next: AnchorStore): number {
    anchors.clear()
    if (next instanceof Map) {
      for (const [sessionId, anchor] of next) anchors.set(String(sessionId), anchor)
    } else if (next && typeof next === 'object') {
      for (const [sessionId, anchor] of Object.entries(next)) anchors.set(String(sessionId), anchor)
    }
    return anchors.size
  }

  /**
   * Replace the pending-question snapshot (in memory only). An empty list is the
   * normal "nobody is waiting" state and must clear the map, not be ignored.
   */
  function setAsks(rows: unknown, meta: AskMeta | null = null): number {
    asks.clear()
    for (const row of Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []) {
      const sessionId = String((row && row.sessionId) || '')
      if (!sessionId) continue
      asks.set(sessionId, {
        kind: String(row.kind || 'open'),
        count: number(row.count),
        question: String(row.question || ''),
        header: String(row.header || ''),
        callId: String(row.callId || ''),
      })
    }
    if (meta) asksMeta = { mode: String(meta.mode || 'absent'), source: String(meta.source || 'absent') }
    return asks.size
  }

  /** Pending questions as one payload section; `count` is sessions *and* questions. */
  function askSummary(): AskSummary {
    const sessions = [...asks.entries()].map(([sessionId, ask]) => ({ sessionId, ...ask }))
    return {
      mode: asksMeta.mode,
      source: asksMeta.source,
      count: sessions.length,
      questions: sessions.reduce((sum, ask) => sum + number(ask.count), 0),
      sessions,
    }
  }

  /** Session ids the board already shows: the only candidates an ask read may touch. */
  function askCandidates(): string[] {
    return sessionRows().map(row => String(row.sessionId || '')).filter(Boolean)
  }

  /** Full card list plus counters. */
  function snapshot(): LiveSnapshot {
    const cfg = config()
    const tasks = listTasks(db, { limit: cfg.maxCards }) as unknown as LiveCard[]
    const bindingMap = bindingsByTask(db)
    const cards = tasks.map(task => buildCard(db, task, bindingMap.get(task.id) ?? [], anchors, asks as AskLookup))
    return {
      viewRev,
      cursor: maxCursor(db),
      tasks: cards,
      counts: countByStage(cards),
      generatedAt: now(),
    }
  }

  /** Increment the view revision (after a ledger write or an anchor change). */
  function bump(): number {
    viewRev += 1
    return viewRev
  }

  /**
   * State payload shared by `/state`, `/stream` and the `_watch` tool.
   * @param params - `{cursor?, limit?, capability?, includeEvents?}`
   * @returns state payload
   */
  function state(params: LiveStateParams = {}): LiveStatePayload {
    const cfg = config()
    const snapshotValue = snapshot()
    const cursor = Math.max(0, Number(params.cursor) || 0)
    const lane = executionLane(snapshotValue.tasks)
    const events = params.includeEvents === false
      ? []
      : readEvents(db, { since: cursor, limit: params.limit ?? 200 })
    return {
      ok: true,
      viewRev: snapshotValue.viewRev,
      cursor: snapshotValue.cursor,
      tasks: snapshotValue.tasks,
      counts: snapshotValue.counts,
      /* `sessions` is what is executing now and `parked.stalled` holds non-running
         unfinished rows. `execution.stalled` remains an empty compatibility list:
         completed work is carried only by its done-zone card. `stageBuckets` reads
         only the running rows, so the parked relocation rule is unchanged. */
      execution: { sessions: lane.sessions, stalled: lane.stalled },
      parked: { stalled: lane.parked },
      stages: stageBuckets(snapshotValue.tasks, lane.sessions),
      asks: askSummary(),
      events,
      generatedAt: snapshotValue.generatedAt,
      capability: params.capability ?? null,
      limits: { maxCards: cfg.maxCards, streamThrottleMs: cfg.streamThrottleMs },
    }
  }

  /**
   * Which column each card belongs in.
   *
   * A parked card whose session is running is *shown* in execution while it
   * stays `parked` in the ledger: the human asked to shelve it, but work is
   * happening, so hiding it under the parking column would be a lie. The
   * relocation is exclusive — a card appears in exactly one column — because a
   * board that shows the same card twice cannot be trusted at all.
   *
   * @param tasks - card projections
   * @param lane - execution-lane rows (they carry `bound`)
   * @returns `{byStage: {stage: [cards]}, relocated: [cardIds]}`
   */
  function stageBuckets(tasks: unknown, lane: unknown): { byStage: Record<string, LiveCard[]>; relocated: unknown[] } {
    const list = Array.isArray(tasks) ? (tasks as LiveCard[]) : []
    const running = new Set<string>()
    for (const row of Array.isArray(lane) ? (lane as LaneRow[]) : []) {
      /* Only a *running* bound session relocates a card; a stale one does not,
         otherwise a dead session would keep a parked card out of the parking zone. */
      if (row && row.bound === true && row.sessionId && row.state === 'running') running.add(String(row.sessionId))
    }
    const byStage: Record<string, LiveCard[]> = {}
    const relocated: unknown[] = []
    for (const card of list) {
      let stage = String(card.stage || '')
      if (stage === 'parked') {
        const boundIds = (Array.isArray(card.bindings) ? card.bindings : []).map(binding => String(binding?.sessionId || ''))
        const live = boundIds.find(id => id && running.has(id))
        if (live) {
          stage = 'execution'
          relocated.push(card.id)
        }
      }
      ;(byStage[stage] || (byStage[stage] = [])).push(card)
    }
    return { byStage, relocated }
  }

  /**
   * Replace the whole-plane session census. Kept apart from `anchors`, which only
   * holds the sessions bound to execution-zone cards: a running-but-unbound
   * session must still reach the header.
   */
  function setCensus(rows: unknown): number {
    census = (Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []).map(row => ({
      sessionId: String((row && row.sessionId) || ''),
      percent: number(row && row.percent),
      done: number(row && row.done),
      total: number(row && row.total),
      todoDone: number(row && row.todoDone),
      todoTotal: number(row && row.todoTotal),
      staleMin: number(row && row.staleMin),
      etaMin: row && row.etaMin !== undefined && row.etaMin !== null ? number(row.etaMin) : null,
      /* 没带 state 的行按陈旧度推断：缺字段不等于「离线」，否则在跑的会话会被道丢掉。 */
      state: String((row && row.state) || (number(row && row.staleMin) < 5 ? 'running' : 'stale')),
      doing: number(row && row.doing),
      blocked: number(row && row.blocked),
      items: Array.isArray(row && row.items) ? (row.items as unknown[]) : [],
      plan: row && row.plan === true,
      /* Same field the anchor plane now carries: the slug a session is bound to,
         or '' when it is not bound to a plan directory. */
      planSlug: String((row && row.planSlug) || ''),
      objective: String((row && row.objective) || ''),
      step: String((row && row.step) || ''),
    })).filter(row => row.sessionId)
    return census.length
  }

  /**
   * The execution-zone live lane: every session that carries a plan (an anchor
   * with a task total) whether or not a card is bound to it, plus every session
   * a card is bound to. A plan-backed session used to be visible only after it
   * was dragged into the execution zone, so a plan running in the plan zone read
   * as idle. Ordering is stable and never depends on map iteration.
   *
   * Rows are split by liveness: unfinished `running` work stays in `sessions`,
   * every other unfinished row goes to `parked` (offline included). Completed
   * work is omitted from all three lists: completion means a bound card in
   * `done` or progress that reached its total. Done cards remain visible in the
   * done column; `stalled` stays as an empty compatibility list so a completed
   * session is never repeated as a stalled row. All lists carry identical row shapes.
   *
   * @param tasks - card projections, for the `cardId` back-reference
   * @returns `{sessions: [...], stalled: [...], parked: [...]}`
   */
  function executionLane(tasks: LiveCard[] | null = null): { sessions: LaneRow[]; stalled: LaneRow[]; parked: LaneRow[] } {
    const cards = Array.isArray(tasks) ? tasks : snapshot().tasks
    const bySession = new Map<string, { cardId: string; stage: string }>()
    /* A plan slug whose card is already in the done column is completed work
       even when the session was never bound to that card. A slug that also has
       a non-done card is an active re-run and must keep its live row. */
    const doneSlugs = new Set<string>()
    const openSlugs = new Set<string>()
    for (const card of cards) {
      const slug = String(card.planSlug || '')
      if (!slug) continue
      if (String(card.stage ?? '') === 'done') doneSlugs.add(slug)
      else openSlugs.add(slug)
    }
    /* The Chinese title lives on the card, not on the anchor: index it by card id
       (bound sessions) and by plan slug (a plan running with no card bound yet). */
    const titleByCard = new Map<string, string>()
    const titleBySlug = new Map<string, string>()
    for (const card of cards) {
      const slug = String(card.planSlug || '')
      const title = String(card.title || '')
      if (!title) continue
      if (slug && !titleBySlug.has(slug)) titleBySlug.set(slug, title)
      if (card.id) titleByCard.set(String(card.id), title)
    }
    for (const card of cards) {
      for (const binding of Array.isArray(card.bindings) ? card.bindings : []) {
        const id = String(binding?.sessionId || '')
        if (id) bySession.set(id, { cardId: card.id, stage: String(card.stage ?? '') })
      }
    }
    const rows = new Map(sessionRows().map(row => [row.sessionId, row]))
    const sessions: LaneRow[] = []
    const parked: LaneRow[] = []
    for (const [sessionId, row] of rows) {
      const binding = bySession.get(sessionId) || null
      /* A registered plan is not work; an *unfinished* plan is. Otherwise every
         idle anchor with a stale total would sit in the execution lane. */
      const planBacked = row.plan === true || number(row.total) > 0
      const owes = number(row.total) > number(row.done)
      if (!binding && !(planBacked && owes)) continue
      const state = String(row.state || 'offline')
      const total = number(row.total)
      const done = number(row.done)
      const objective = String(row.objective || '').trim()
      const cardComplete = Boolean(binding && binding.stage === 'done')
      const progressComplete = total > 0 && done >= total
      const slug = String(row.planSlug || '')
      const planComplete = !binding && Boolean(slug) && doneSlugs.has(slug) && !openSlugs.has(slug)
      /* The parked stalled strip lists tracked projects. A non-running session
         whose anchor carries no objective would otherwise render a bare "No
         objective" row; that is todo-list residue, not a stalled project.
         Running sessions stay visible: live work must never be hidden. */
      const untracked = state !== 'running' && objective === ''
      /* Completed work never enters a live lane. A done card is already shown in
         the done column; a finished plan (with or without its card still open)
         must not reappear in parked or stalled, even while a stale running flag
         is still being reported. An unbound plan row whose slug belongs to a
         done card is completed project work too, regardless of the session's
         last reported progress. */
      if (cardComplete || progressComplete || planComplete || untracked) continue
      const laneRow: LaneRow = {
        sessionId,
        percent: Math.max(0, Math.min(100, Math.round(number(row.percent)))),
        done,
        total,
        todoDone: number(row.todoDone),
        todoTotal: number(row.todoTotal),
        staleMin: number(row.staleMin),
        etaMin: row.etaMin === undefined ? null : row.etaMin,
        state,
        objective,
        step: String(row.step || ''),
        doing: number(row.doing),
        blocked: number(row.blocked),
        items: Array.isArray(row.items) ? row.items : [],
        /* The plan directory this session is bound to; '' renders as the weak
           "no plan" placeholder in the UI. Identical field on both lists. */
        planSlug: String(row.planSlug || ''),
        /* Bound card first (a binding is exact), then a slug lookup; '' tells the
           UI to fall back to the slug, which is still better than nothing. */
        planTitle: (binding ? titleByCard.get(String(binding.cardId)) : '') ||
          (row.planSlug ? titleBySlug.get(String(row.planSlug)) : '') || '',
        ask: asks.get(sessionId) || null,
        cardId: binding ? String(binding.cardId) : null,
        bound: Boolean(binding),
        stage: binding ? String(binding.stage) : null,
      }
      if (state === 'running') sessions.push(laneRow)
      else parked.push(laneRow)
    }
    /* A waiting session outranks a fresh one: the board exists to show what needs
       a human. open first, then continued (timed out but still answerable). */
    const rank = (row: LaneRow): number => (row.ask && row.ask.kind === 'open' ? 0 : row.ask ? 1 : 2)
    const order = (a: LaneRow, b: LaneRow): number => (rank(a) - rank(b)) || (a.staleMin - b.staleMin) || (b.percent - a.percent) || a.sessionId.localeCompare(b.sessionId)
    return { sessions: sessions.sort(order), stalled: [], parked: parked.sort(order) }
  }

  /**
   * Anchor rows for `/state.sessions`: the census is the base, plus any session
   * the card poller knows about (a bound session must never be missing just
   * because the census has not ticked yet).
   */
  function sessionRows(): CensusRow[] {
    const seen = new Set(census.map(row => row.sessionId))
    const out: CensusRow[] = census.slice()
    for (const [sessionId, anchorValue] of anchors.entries()) {
      if (seen.has(sessionId)) continue
      const anchor = anchorValue as LiveAnchor | null
      const summary = (anchor && anchor.board && anchor.board.summary) || {}
      const time = (anchor && anchor.time) || {}
      const boardInFlight = anchor?.board?.inFlight
      const inFlight = Array.isArray(boardInFlight) ? boardInFlight[0] as Record<string, unknown> : null
      out.push({
        sessionId,
        percent: number(summary.percent),
        done: number(summary.done),
        total: number(summary.total),
        todoDone: number(time.todoDone),
        todoTotal: number(time.todoTotal),
        staleMin: number(time.staleMin),
        etaMin: time.etaMin === undefined || time.etaMin === null ? null : number(time.etaMin),
        state: classifySession(anchor),
        plan: Boolean(anchor && anchor.board && anchor.board.enabled) && number(summary.total) > 0,
        /* progress-union 0.17.1 writes `planSlug` on the anchor; the fallback row
           must carry it too, or a bound session the census has not seen yet would
           render as "unbound" for one tick. */
        planSlug: String((anchor && anchor.planSlug) || ''),
        objective: String(anchor?.board?.segment?.objective || ''),
        step: inFlight ? String(inFlight.title || '') : '',
      })
    }
    return out
  }

  /**
   * Anchor summary for `/state.sessions` and the header badges. `running` holds
   * sessions that are active right now but bound to no card yet — without it a
   * busy, unbound session looked like nothing was happening on the board.
   */
  function sessionSummary(mode = 'absent', tasks: LiveCard[] | null = null): SessionSummaryPayload {
    const sessions = sessionRows()
    const cards = tasks ?? snapshot().tasks
    const reading = { sessions } as unknown as { sessions: Array<{ sessionId?: string | null; percent?: number | null; staleMin?: number | null }> }
    return { mode, total: sessions.length, sessions, running: runningSessions(reading, cards) }
  }

  return {
    get viewRev() { return viewRev },
    config,
    snapshot,
    bump,
    state,
    setAnchors,
    setCensus,
    setAsks,
    askSummary,
    askCandidates,
    sessionSummary,
    executionLane,
    stageBuckets,
    get anchorCount() { return anchors.size },
  }
}

/**
 * Execution-zone sub-progress poller. Targets are exactly the cards in the
 * execution zone with at least one binding; an empty execution zone means no
 * timer at all (0 polling). Non-empty means a 1 s `list()` fallback plus a
 * per-session subscription when the anchor plane is an in-process service.
 *
 * @param options - `{db, anchorClient, onAnchors, intervalMs?, setIntervalImpl?, clearIntervalImpl?}`
 * @returns `{targets, refresh, start, stop, dispose, timers, active}`
 */
export function createProgressPoller(options: ProgressPollerOptions = {}): ProgressPoller {
  const db = options.db || null
  let anchorClient: PollerAnchorClient | null = options.anchorClient || null
  const intervalMs = Math.max(100, Number(options.intervalMs) || 1000)
  const onAnchors = typeof options.onAnchors === 'function' ? options.onAnchors : () => {}
  const setIntervalImpl = options.setIntervalImpl || setInterval
  const clearIntervalImpl = options.clearIntervalImpl || clearInterval
  const timers: PollerTimers = { ticks: 0, started: 0, cleared: 0, subscribed: 0, unsubscribed: 0 }
  const subscriptions = new Map<string, () => void>()
  let timer: ReturnType<typeof setInterval> | null = null

  function targets(): Array<{ taskId: string; sessionId: string }> {
    if (!db) return []
    const bindingMap = bindingsByTask(db)
    const out: Array<{ taskId: string; sessionId: string }> = []
    for (const task of listTasks(db, { limit: 500 })) {
      if (!task || task.stage !== 'execution') continue
      for (const binding of bindingMap.get(task.id) ?? []) {
        out.push({ taskId: task.id, sessionId: String(binding?.sessionId ?? '') })
      }
    }
    return out
  }

  function subscribe(list: Array<{ taskId: string; sessionId: string }>): void {
    if (!anchorClient || anchorClient.mode !== 'service' || typeof anchorClient.subscribe !== 'function') return
    const wanted = new Set(list.map(entry => entry.sessionId))
    for (const sessionId of [...subscriptions.keys()]) {
      if (wanted.has(sessionId)) continue
      const off = subscriptions.get(sessionId)
      if (off) off()
      subscriptions.delete(sessionId)
      timers.unsubscribed += 1
    }
    for (const sessionId of wanted) {
      if (subscriptions.has(sessionId)) continue
      const off = anchorClient.subscribe(() => { refresh().catch(() => {}) }, sessionId)
      if (typeof off === 'function') {
        subscriptions.set(sessionId, off as () => void)
        timers.subscribed += 1
      }
    }
  }

  /**
   * Swap the anchor client at runtime (the host may load `progressAnchor`
   * after this plugin). Drops every subscription taken against the old client,
   * because those closures belong to the old service instance.
   * @param next - new client, or `null` to go dark
   * @returns the client now in use
   */
  function setAnchorClient(next: PollerAnchorClient | null | undefined): PollerAnchorClient | null {
    for (const off of subscriptions.values()) {
      try { off() } catch { /* a broken subscription must not block the swap */ }
    }
    subscriptions.clear()
    anchorClient = next || null
    return anchorClient
  }

  async function refresh(): Promise<PollerReport> {
    timers.ticks += 1
    const list = targets()
    if (list.length === 0) {
      stop()
      onAnchors(new Map())
      return { targets: 0, polled: false, anchors: 0 }
    }
    subscribe(list)
    if (!anchorClient || anchorClient.mode === 'absent') {
      onAnchors(new Map())
      return { targets: list.length, polled: false, anchors: 0, degraded: true }
    }
    const wanted = new Set(list.map(entry => entry.sessionId))
    const next = new Map<string, unknown>()
    try {
      const entries = anchorClient.list ? await anchorClient.list() : []
      for (const entry of entries) {
        if (!wanted.has(entry.sessionId)) continue
        const anchor = anchorClient.get ? await anchorClient.get(entry.sessionId) : null
        if (anchor) next.set(entry.sessionId, anchor)
      }
    } catch {
      // An anchor-plane failure degrades to "absent"; it never escapes.
    }
    onAnchors(next)
    return { targets: list.length, polled: true, anchors: next.size }
  }

  function start(): ReturnType<typeof setInterval> | null {
    if (timer) return timer
    if (targets().length === 0) return null
    timers.started += 1
    timer = setIntervalImpl(() => { refresh().catch(() => {}) }, intervalMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
    return timer
  }

  function stop(): void {
    if (!timer) return
    clearIntervalImpl(timer)
    timers.cleared += 1
    timer = null
  }

  function dispose(): void {
    stop()
    for (const off of subscriptions.values()) {
      try { off() } catch { /* an anchor subscription must not break dispose */ }
    }
    subscriptions.clear()
  }

  return {
    targets,
    refresh,
    start,
    stop,
    dispose,
    setAnchorClient,
    timers,
    get active() { return Boolean(timer) },
    get mode() { return anchorClient ? anchorClient.mode ?? 'absent' : 'absent' },
  }
}
