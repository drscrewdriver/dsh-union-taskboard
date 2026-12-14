/**
 * Session activity state machine. Pure: one anchor in, one state out.
 *
 * `running`  staleMin < 5
 * `stale`    5 <= staleMin < 30
 * `offline`  staleMin >= 30 (outranks every other state), or the anchor is missing
 * `finished` done === total > 0 and staleMin >= 5 (outranks `stale`)
 */

export type SessionState = 'running' | 'stale' | 'offline' | 'finished'

export const SESSION_STATES: readonly SessionState[] = Object.freeze([
  'running',
  'stale',
  'offline',
  'finished',
])

/** The slice of a progress-union anchor the classifier reads. */
export interface AnchorLike {
  board?: {
    summary?: {
      done?: number | string | null
      total?: number | string | null
    } | null
  } | null
  time?: {
    staleMin?: number | string | null
  } | null
}

/**
 * Classify one session anchor.
 * @param anchor - progress-union anchor, or null when unavailable
 * @returns 'running' | 'stale' | 'offline' | 'finished'
 */
export function classifySession(anchor: AnchorLike | null | undefined | unknown): SessionState {
  if (!anchor || typeof anchor !== 'object') return 'offline'
  const a = anchor as AnchorLike
  const summary = (a.board && a.board.summary) || {}
  const staleMin = Number(a.time && a.time.staleMin)
  const stale = Number.isFinite(staleMin) ? staleMin : 0
  const done = Number(summary.done) || 0
  const total = Number(summary.total) || 0
  if (stale >= 30) return 'offline'
  if (done > 0 && done === total && stale >= 5) return 'finished'
  if (stale < 5) return 'running'
  return 'stale'
}
