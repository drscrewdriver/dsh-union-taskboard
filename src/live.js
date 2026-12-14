import { bindingsByTask, getPlanCache, listTasks, maxCursor, readEvents } from './ledger.js'
import { STAGES } from './schema.js'
import { classifySession } from './watch-states.js'
import { runningSessions } from './sessions.js'

function countByStage(tasks) {
  const counts = Object.fromEntries(STAGES.map(stage => [stage, 0]))
  for (const task of tasks) counts[task.stage] = (counts[task.stage] ?? 0) + 1
  return counts
}

function number(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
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
export function aggregateProgress(task, bindings, anchors) {
  const list = []
  const read = (sessionId) => {
    if (anchors instanceof Map) return anchors.get(sessionId) ?? null
    if (anchors && typeof anchors === 'object') return anchors[sessionId] ?? null
    return null
  }
  for (const binding of Array.isArray(bindings) ? bindings : []) {
    const sessionId = String(binding.sessionId ?? '')
    const anchor = read(sessionId)
    if (!anchor) {
      list.push({
        sessionId,
        title: binding.sessionTitle || sessionId,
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
      title: binding.sessionTitle || sessionId,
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
  const anchorState = list.length === 0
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
export function buildCard(db, task, bindings, anchors, asks = null) {
  const plan = getPlanCache(db, task.id)
  const progress = aggregateProgress(task, bindings, anchors)
  /* The first bound session that is waiting on a human; a card with three bound
     sessions but no question must not be marked as waiting. */
  const ask = Array.isArray(bindings)
    ? bindings.map(binding => asks && typeof asks.get === 'function' ? asks.get(String(binding.sessionId || '')) : null).find(Boolean) || null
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
  }
}

/**
 * In-memory view of the whole board. `viewRev` bumps on every ledger write and
 * on every anchor notification; it is the only ordering signal SSE clients need.
 * @param options - `{db, configReader, now?, anchorClient?}`
 * @returns live view API
 */
export function createLiveView(options = {}) {
  const db = options.db
  const configReader = options.configReader
  const now = options.now || Date.now
  const anchors = new Map()
  const asks = new Map()
  let asksMeta = { mode: 'absent', source: 'absent' }
  let census = []
  let viewRev = 1

  function config() {
    return configReader ? configReader.get() : { maxCards: 500 }
  }

  /** Replace the anchor snapshot (in memory only). */
  function setAnchors(next) {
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
  function setAsks(rows, meta = null) {
    asks.clear()
    for (const row of Array.isArray(rows) ? rows : []) {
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
  function askSummary() {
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
  function askCandidates() {
    return sessionRows().map(row => String(row.sessionId || '')).filter(Boolean)
  }

  /** Full card list plus counters. */
  function snapshot() {
    const cfg = config()
    const tasks = listTasks(db, { limit: cfg.maxCards })
    const bindingMap = bindingsByTask(db)
    const cards = tasks.map(task => {
      const card = buildCard(db, task, bindingMap.get(task.id) ?? [], anchors, asks)
      return { ...card, archived: Number(card.archivedAt || 0) > 0 }
    })
    return {
      viewRev,
      cursor: maxCursor(db),
      tasks: cards,
      counts: countByStage(cards),
      generatedAt: now(),
    }
  }

  /** Increment the view revision (after a ledger write or an anchor change). */
  function bump() {
    viewRev += 1
    return viewRev
  }

  /**
   * State payload shared by `/state`, `/stream` and the `_watch` tool.
   * @param params - `{cursor?, limit?, capability?, includeEvents?}`
   * @returns state payload
   */
  function state(params = {}) {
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
      /* `sessions` is what is executing now; `stalled` holds sessions whose work
         stopped without finishing. They are kept apart so the column header does
         not count a dead session as live. `stageBuckets` only ever reads the
         running rows, so the parked relocation rule is unchanged. */
      execution: { sessions: lane.sessions, stalled: lane.stalled },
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
  function stageBuckets(tasks, lane) {
    const list = Array.isArray(tasks) ? tasks : []
    const running = new Set()
    for (const row of Array.isArray(lane) ? lane : []) {
      /* Only a *running* bound session relocates a card; a stale one does not,
         otherwise a dead session would keep a parked card out of the parking zone. */
      if (row && row.bound === true && row.sessionId && row.state === 'running') running.add(String(row.sessionId))
    }
    const byStage = {}
    const relocated = []
    for (const card of list) {
      let stage = String(card.stage || '')
      if (stage === 'parked') {
        const boundIds = (Array.isArray(card.bindings) ? card.bindings : []).map(binding => String(binding.sessionId || ''))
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
  function setCensus(rows) {
    census = (Array.isArray(rows) ? rows : []).map(row => ({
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
      items: Array.isArray(row && row.items) ? row.items : [],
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
   * Rows are split by liveness: `running` / `finished` stay in `sessions`,
   * `stale` goes to `stalled`, and `offline` is dropped from both. A stalled
   * session is real information (work stopped) but it is not "executing", so
   * mixing it into the main list made the column lie about what is happening
   * now. Both sides carry identical row shapes.
   *
   * @param tasks - card projections, for the `cardId` back-reference
   * @returns `{sessions: [...], stalled: [...]}`
   */
  function executionLane(tasks = null) {
    const cards = Array.isArray(tasks) ? tasks : snapshot().tasks
    const bySession = new Map()
    /* The Chinese title lives on the card, not on the anchor: index it by card id
       (bound sessions) and by plan slug (a plan running with no card bound yet). */
    const titleByCard = new Map()
    const titleBySlug = new Map()
    for (const card of cards) {
      const slug = String(card.planSlug || '')
      const title = String(card.title || '')
      if (!title) continue
      if (slug && !titleBySlug.has(slug)) titleBySlug.set(slug, title)
      if (card.id) titleByCard.set(String(card.id), title)
    }
    for (const card of cards) {
      for (const binding of Array.isArray(card.bindings) ? card.bindings : []) {
        const id = String(binding.sessionId || '')
        if (id) bySession.set(id, { cardId: card.id, stage: card.stage })
      }
    }
    const rows = new Map(sessionRows().map(row => [row.sessionId, row]))
    const sessions = []
    const stalled = []
    for (const [sessionId, row] of rows) {
      const binding = bySession.get(sessionId) || null
      /* A registered plan is not work; an *unfinished* plan is. Otherwise every
         idle anchor with a stale total would sit in the execution lane. */
      const planBacked = row.plan === true || number(row.total) > 0
      const owes = number(row.total) > number(row.done)
      if (!binding && !(planBacked && owes)) continue
      const state = String(row.state || 'offline')
      if (state === 'offline') continue
      const laneRow = {
        sessionId,
        percent: Math.max(0, Math.min(100, Math.round(number(row.percent)))),
        done: number(row.done),
        total: number(row.total),
        todoDone: number(row.todoDone),
        todoTotal: number(row.todoTotal),
        staleMin: number(row.staleMin),
        etaMin: row.etaMin === undefined ? null : row.etaMin,
        state,
        objective: String(row.objective || ''),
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
      ;(state === 'stale' ? stalled : sessions).push(laneRow)
    }
    /* A waiting session outranks a fresh one: the board exists to show what needs
       a human. open first, then continued (timed out but still answerable). */
    const rank = (row) => (row.ask && row.ask.kind === 'open' ? 0 : row.ask ? 1 : 2)
    const order = (a, b) => (rank(a) - rank(b)) || (a.staleMin - b.staleMin) || (b.percent - a.percent) || a.sessionId.localeCompare(b.sessionId)
    return { sessions: sessions.sort(order), stalled: stalled.sort(order) }
  }

  /**
   * Anchor rows for `/state.sessions`: the census is the base, plus any session
   * the card poller knows about (a bound session must never be missing just
   * because the census has not ticked yet).
   */
  function sessionRows() {
    const seen = new Set(census.map(row => row.sessionId))
    const out = census.slice()
    for (const [sessionId, anchor] of anchors.entries()) {
      if (seen.has(sessionId)) continue
      const summary = (anchor && anchor.board && anchor.board.summary) || {}
      const time = (anchor && anchor.time) || {}
      const inFlight = Array.isArray(anchor?.board?.inFlight) ? anchor.board.inFlight[0] : null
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
  function sessionSummary(mode = 'absent', tasks = null) {
    const sessions = sessionRows()
    const cards = tasks ?? snapshot().tasks
    return { mode, total: sessions.length, sessions, running: runningSessions({ sessions }, cards) }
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
export function createProgressPoller(options = {}) {
  const db = options.db
  let anchorClient = options.anchorClient || null
  const intervalMs = Math.max(100, Number(options.intervalMs) || 1000)
  const onAnchors = typeof options.onAnchors === 'function' ? options.onAnchors : () => {}
  const setIntervalImpl = options.setIntervalImpl || setInterval
  const clearIntervalImpl = options.clearIntervalImpl || clearInterval
  const timers = { ticks: 0, started: 0, cleared: 0, subscribed: 0, unsubscribed: 0 }
  const subscriptions = new Map()
  let timer = null

  function targets() {
    if (!db) return []
    const bindingMap = bindingsByTask(db)
    const out = []
    for (const task of listTasks(db, { limit: 500 })) {
      if (task.stage !== 'execution') continue
      for (const binding of bindingMap.get(task.id) ?? []) {
        out.push({ taskId: task.id, sessionId: String(binding.sessionId ?? '') })
      }
    }
    return out
  }

  function subscribe(list) {
    if (!anchorClient || anchorClient.mode !== 'service' || typeof anchorClient.subscribe !== 'function') return
    const wanted = new Set(list.map(entry => entry.sessionId))
    for (const sessionId of [...subscriptions.keys()]) {
      if (wanted.has(sessionId)) continue
      subscriptions.get(sessionId)()
      subscriptions.delete(sessionId)
      timers.unsubscribed += 1
    }
    for (const sessionId of wanted) {
      if (subscriptions.has(sessionId)) continue
      const off = anchorClient.subscribe(() => { refresh().catch(() => {}) }, sessionId)
      if (typeof off === 'function') {
        subscriptions.set(sessionId, off)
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
  function setAnchorClient(next) {
    for (const off of subscriptions.values()) {
      try { off() } catch { /* a broken subscription must not block the swap */ }
    }
    subscriptions.clear()
    anchorClient = next || null
    return anchorClient
  }

  async function refresh() {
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
    const next = new Map()
    try {
      const entries = await anchorClient.list()
      for (const entry of entries) {
        if (!wanted.has(entry.sessionId)) continue
        const anchor = await anchorClient.get(entry.sessionId)
        if (anchor) next.set(entry.sessionId, anchor)
      }
    } catch {
      // An anchor-plane failure degrades to "absent"; it never escapes.
    }
    onAnchors(next)
    return { targets: list.length, polled: true, anchors: next.size }
  }

  function start() {
    if (timer) return timer
    if (targets().length === 0) return null
    timers.started += 1
    timer = setIntervalImpl(() => { refresh().catch(() => {}) }, intervalMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
    return timer
  }

  function stop() {
    if (!timer) return
    clearIntervalImpl(timer)
    timers.cleared += 1
    timer = null
  }

  function dispose() {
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
    get mode() { return anchorClient ? anchorClient.mode : 'absent' },
  }
}
