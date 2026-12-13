/**
 * Session census: a slow, whole-plane read of the anchor list.
 *
 * Card sub-progress only needs the sessions bound to execution-zone cards, so
 * the poller deliberately targets a small set and stops entirely when that set
 * is empty. That made a session which is *running* but bound to no card
 * completely invisible on the board — the user sees an active task and the
 * board shows nothing.
 *
 * The census is the other half: one `list()` every `intervalMs` (10 s by
 * default), independent of card bindings, feeding the header strip and any
 * later consumer that wants "what is running right now". It never throws; a
 * failing plane degrades to an empty census.
 */

/** Default census cadence: slow enough to be free, fast enough to feel live. */
export const CENSUS_INTERVAL_MS = 10_000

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
  const timers = { ticks: 0, started: 0, cleared: 0 }
  let timer = null

  /** Swap the client at runtime; a late-loaded service must not stay unseen. */
  function setAnchorClient(next) {
    anchorClient = next || null
    return anchorClient
  }

  async function refresh() {
    timers.ticks += 1
    if (!anchorClient || anchorClient.mode === 'absent') {
      onCensus([])
      return { polled: false, sessions: 0 }
    }
    let rows = []
    try {
      const entries = await anchorClient.list()
      rows = entries
        .map(entry => ({
          sessionId: String(entry && entry.sessionId ? entry.sessionId : ''),
          percent: Number(entry && entry.anchor && entry.anchor.board && entry.anchor.board.summary
            ? entry.anchor.board.summary.percent
            : 0) || 0,
          staleMin: Number(entry && entry.anchor && entry.anchor.time ? entry.anchor.time.staleMin : 0) || 0,
        }))
        .filter(row => row.sessionId)
    } catch {
      rows = []
    }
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
    dispose: stop,
    timers,
    get active() { return timer !== null },
    get intervalMs() { return intervalMs },
  }
}
