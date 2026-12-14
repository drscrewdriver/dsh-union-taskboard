/**
 * Live-session projection for the board header.
 *
 * A session that is running but bound to no card used to be invisible: the
 * board only drew sub-progress on cards that already had a binding, so a busy
 * session looked like nothing was happening. This module keeps the reading
 * pure so the client can be fed a ready-made list and the rule is assertable.
 */

/** Stale minutes under which a session counts as running (mirrors watch-states). */
export const RUNNING_STALE_MIN = 5
/** Header strip cap; a long tail of stale sessions is noise, not information. */
export const RUNNING_LIMIT = 8

/** A card projection as far as the board header cares. */
export interface CardLike {
  bindings?: Array<{ sessionId?: string | null } | null> | null
}

/** One session reading from the anchor poller. */
export interface SessionReading {
  sessionId?: string | null
  percent?: number | string | null
  staleMin?: number | string | null
  done?: number | string | null
  total?: number | string | null
  plan?: string | null
  bound?: boolean | null
}

/** Anything shaped like `{ mode, sessions }` from the session census. */
export interface SessionSummaryLike {
  mode?: string
  sessions?: Array<SessionReading | null> | null
}

/** What the header strip renders. */
export interface RunningSession {
  sessionId: string
  percent: number
  staleMin: number
  bound: false
}

/** Every session id already referenced by a card binding. */
export function boundSessionIds(cards: unknown): Set<string> {
  const out = new Set<string>()
  for (const card of Array.isArray(cards) ? (cards as Array<CardLike | null>) : []) {
    if (!card) continue
    for (const binding of Array.isArray(card.bindings) ? card.bindings : []) {
      const id = String((binding && binding.sessionId) || '')
      if (id) out.add(id)
    }
  }
  return out
}

/**
 * Whether a session has anything left to do.
 *
 * An anchor with no task total is not "work in progress", it is a session that
 * never registered a plan — the board used to list those as running, so eight
 * empty anchors buried the two sessions that were actually moving. A session
 * counts as having work when its plan is unfinished or a card is bound to it.
 *
 * @param session - `{done, total, plan, bound}`
 * @returns `true` when the session still owes work
 */
export function hasWork(session: SessionReading | null | undefined): boolean {
  if (!session || typeof session !== 'object') return false
  if (session.bound === true) return true
  const done = Number(session.done ?? 0) || 0
  const total = Number(session.total ?? 0) || 0
  return total > done
}

/**
 * Sessions worth showing in the header: running (not stale/offline), carrying
 * unfinished work, not bound to any card yet, freshest and most complete first.
 *
 * @param summary - `{mode, sessions:[{sessionId, percent, staleMin, done, total}]}`
 * @param cards - card projections (for the already-bound set)
 * @param limit - cap, `RUNNING_LIMIT` by default
 * @returns `[{sessionId, percent, staleMin, bound:false}]`
 */
export function runningSessions(
  summary: SessionSummaryLike | null | undefined,
  cards: unknown,
  limit: number = RUNNING_LIMIT,
): RunningSession[] {
  const sessions: Array<SessionReading | null> = summary && Array.isArray(summary.sessions) ? summary.sessions : []
  const bound = boundSessionIds(cards)
  const cap = Math.max(1, Number(limit) || RUNNING_LIMIT)
  return sessions
    .filter((session): session is SessionReading => Boolean(session && session.sessionId))
    .filter(session => Number(session.staleMin) < RUNNING_STALE_MIN)
    .filter(session => hasWork(session))
    .filter(session => !bound.has(String(session.sessionId)))
    .map(session => ({
      sessionId: String(session.sessionId),
      percent: Math.max(0, Math.min(100, Math.round(Number(session.percent) || 0))),
      staleMin: Math.max(0, Math.round(Number(session.staleMin) || 0)),
      bound: false as const,
    }))
    .sort((a, b) => (b.percent - a.percent) || (a.staleMin - b.staleMin) || a.sessionId.localeCompare(b.sessionId))
    .slice(0, cap)
}
