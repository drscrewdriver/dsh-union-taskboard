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
export function buildCard(db, task, bindings, anchors) {
  const plan = getPlanCache(db, task.id)
  const progress = aggregateProgress(task, bindings, anchors)
  return {
    ...task,
    plan,
    bindings,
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

  /** Full card list plus counters. */
  function snapshot() {
    const cfg = config()
    const tasks = listTasks(db, { limit: cfg.maxCards })
    const bindingMap = bindingsByTask(db)
    const cards = tasks.map(task => {
      const card = buildCard(db, task, bindingMap.get(task.id) ?? [], anchors)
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
    const events = params.includeEvents === false
      ? []
      : readEvents(db, { since: cursor, limit: params.limit ?? 200 })
    return {
      ok: true,
      viewRev: snapshotValue.viewRev,
      cursor: snapshotValue.cursor,
      tasks: snapshotValue.tasks,
      counts: snapshotValue.counts,
      events,
      generatedAt: snapshotValue.generatedAt,
      capability: params.capability ?? null,
      limits: { maxCards: cfg.maxCards, streamThrottleMs: cfg.streamThrottleMs },
    }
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
      staleMin: number(row && row.staleMin),
    })).filter(row => row.sessionId)
    return census.length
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
      out.push({
        sessionId,
        percent: number(anchor && anchor.board && anchor.board.summary ? anchor.board.summary.percent : 0),
        staleMin: number(anchor && anchor.time ? anchor.time.staleMin : 0),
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
    sessionSummary,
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
