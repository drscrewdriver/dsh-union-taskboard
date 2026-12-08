/**
 * Session activity state machine. Pure: one anchor in, one state out.
 *
 * `running`  staleMin < 5
 * `stale`    5 <= staleMin < 30
 * `offline`  staleMin >= 30 (outranks every other state), or the anchor is missing
 * `finished` done === total > 0 and staleMin >= 5 (outranks `stale`)
 */
export const SESSION_STATES = Object.freeze(['running', 'stale', 'offline', 'finished'])

/**
 * Classify one session anchor.
 * @param anchor - progress-union anchor, or null when unavailable
 * @returns 'running' | 'stale' | 'offline' | 'finished'
 */
export function classifySession(anchor) {
  if (!anchor || typeof anchor !== 'object') return 'offline'
  const summary = (anchor.board && anchor.board.summary) || {}
  const staleMin = Number(anchor.time && anchor.time.staleMin)
  const stale = Number.isFinite(staleMin) ? staleMin : 0
  const done = Number(summary.done) || 0
  const total = Number(summary.total) || 0
  if (stale >= 30) return 'offline'
  if (done > 0 && done === total && stale >= 5) return 'finished'
  if (stale < 5) return 'running'
  return 'stale'
}
