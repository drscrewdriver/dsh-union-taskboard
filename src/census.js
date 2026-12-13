/**
 * Session census: a slow, whole-plane read of the anchor list.
 *
 * Card sub-progress only needs the sessions bound to execution-zone cards, so
 * the poller deliberately targets a small set and stops entirely when that set
 * is empty. That made a session which is *running* but bound to no card
 * completely invisible on the board — the user sees an active task and the
 * board shows nothing.
 *
 * The census is the other half: one `list()` per tick, independent of card
 * bindings, feeding the header strip and the execution-zone live lane. When the
 * anchor plane is an in-process service every known session is subscribed, so a
 * progress tick refreshes the lane at the solver's own cadence instead of
 * waiting for the next interval; the interval stays as the fallback. It never
 * throws: a failing plane degrades to an empty census.
 */

/** Default census cadence: slow enough to be free, fast enough to feel live. */
export const CENSUS_INTERVAL_MS = 10_000

function number(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function stateOf(anchor) {
  if (!anchor || typeof anchor !== 'object') return 'offline'
  const stale = number(anchor?.time?.staleMin)
  const done = number(anchor?.board?.summary?.done)
  const total = number(anchor?.board?.summary?.total)
  if (stale >= 30) return 'offline'
  if (done > 0 && done === total && stale >= 5) return 'finished'
  return stale < 5 ? 'running' : 'stale'
}

/**
 * The step a lane row should show.
 *
 * `inFlight` is ordered by the solver's own bookkeeping, which puts blocked
 * tasks first — taking `inFlight[0]` therefore advertised a task that was
 * explicitly *not* running as "what this session is doing". A `doing` task wins
 * over `todo`, and a blocked task is only shown when nothing else is in flight.
 */
export function pickStep(inFlight) {
  const list = Array.isArray(inFlight) ? inFlight.filter(Boolean) : []
  const rank = item => (item.status === 'doing' ? 0 : item.status === 'blocked' ? 2 : 1)
  const best = list
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))[0]
  return best ? best.item : null
}

/** One anchor → one census row. Pure, so the lane rule is assertable. */
export function censusRow(sessionId, anchor) {
  const summary = (anchor && anchor.board && anchor.board.summary) || {}
  const time = (anchor && anchor.time) || {}
  const inFlight = pickStep(anchor && anchor.board && anchor.board.inFlight)
  return {
    sessionId: String(sessionId || ''),
    percent: number(summary.percent),
    done: number(summary.done),
    total: number(summary.total),
    todoDone: number(time.todoDone),
    todoTotal: number(time.todoTotal),
    staleMin: number(time.staleMin),
    etaMin: time.etaMin === undefined || time.etaMin === null ? null : number(time.etaMin),
    state: stateOf(anchor),
    /* The plan a session is explicitly bound to (progress-union writes it into
       the anchor). Empty string means "not bound", never null — the lane row
       renders its own weak placeholder for that case. */
    planSlug: String(anchor?.planSlug || ''),
    plan: Boolean(anchor && anchor.board && anchor.board.enabled) && number(summary.total) > 0,
    objective: String(anchor?.board?.segment?.objective || ''),
    step: inFlight ? String(inFlight.title || '') : '',
    /* Task-group snapshot for the expandable lane row: counts plus the first few
       in-flight items, so expanding costs no extra round trip. */
    doing: number(summary.doing),
    blocked: number(summary.blocked),
    items: (Array.isArray(anchor?.board?.inFlight) ? anchor.board.inFlight : [])
      .slice(0, 6)
      .map(item => ({ title: String(item && item.title || ''), status: String(item && item.status || '') }))
      .filter(item => item.title),
  }
}

/**
 * @param options - `{anchorClient?, intervalMs?, onCensus?, setIntervalImpl?, clearIntervalImpl?}`
 * @returns `{refresh, start, stop, dispose, setAnchorClient, timers, active}`
 */
export function createSessionCensus(options = {}) {
  let anchorClient = options.anchorClient || null
  const intervalMs = Math.max(1000, Number(options.intervalMs) || CENSUS_INTERVAL_MS)
  const onCensus = typeof options.onCensus === 'function' ? options.onCensus : () => {}
  const setIntervalImpl = options.setIntervalImpl || setInterval
  const clearIntervalImpl = options.clearIntervalImpl || clearInterval
  const timers = { ticks: 0, started: 0, cleared: 0, subscribed: 0 }
  const subscriptions = new Map()
  let timer = null
  let pending = false

  /** Swap the client at runtime; a late-loaded service must not stay unseen. */
  function setAnchorClient(next) {
    unsubscribeAll()
    anchorClient = next || null
    return anchorClient
  }

  function unsubscribeAll() {
    for (const off of subscriptions.values()) {
      try { off() } catch { /* a broken subscription must not block the swap */ }
    }
    subscriptions.clear()
  }

  /**
   * Follow the anchor plane for every known session. A progress tick then
   * refreshes the census immediately; the interval remains a safety net.
   */
  function subscribe(rows) {
    if (!anchorClient || anchorClient.mode !== 'service' || typeof anchorClient.subscribe !== 'function') return
    const wanted = new Set(rows.map(row => row.sessionId))
    for (const sessionId of [...subscriptions.keys()]) {
      if (wanted.has(sessionId)) continue
      subscriptions.get(sessionId)()
      subscriptions.delete(sessionId)
    }
    for (const sessionId of wanted) {
      if (subscriptions.has(sessionId)) continue
      const off = anchorClient.subscribe(() => {
        if (pending) return
        pending = true
        Promise.resolve().then(() => { pending = false; return refresh() }).catch(() => { pending = false })
      }, sessionId)
      if (typeof off === 'function') {
        subscriptions.set(sessionId, off)
        timers.subscribed += 1
      }
    }
  }

  async function refresh() {
    timers.ticks += 1
    if (!anchorClient || anchorClient.mode === 'absent') {
      unsubscribeAll()
      onCensus([])
      return { polled: false, sessions: 0 }
    }
    let rows = []
    try {
      const entries = await anchorClient.list()
      rows = entries.map(entry => censusRow(entry && entry.sessionId, entry && entry.anchor)).filter(row => row.sessionId)
    } catch {
      rows = []
    }
    subscribe(rows)
    onCensus(rows)
    return { polled: true, sessions: rows.length }
  }

  function start() {
    if (timer) return timer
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

  return {
    refresh,
    start,
    stop,
    setAnchorClient,
    dispose: () => { stop(); unsubscribeAll() },
    timers,
    get active() { return timer !== null },
    get intervalMs() { return intervalMs },
    get subscribed() { return subscriptions.size },
  }
}
