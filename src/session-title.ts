/**
 * Resolve a session's display title from the host's optional services.
 *
 * The three sources are tried in order and every source is independently
 * guarded: a missing or throwing service degrades to the next one, and an
 * empty result lets the caller fall back to the session id.
 */

/** The host-context slice this lookup needs. */
export interface SessionTitleContext {
  get?: (name: string) => unknown
}

function readTitle(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    const title = (value as { title?: unknown }).title
    if (typeof title === 'string') return title.trim()
  }
  return ''
}

/**
 * Resolve the title shown next to a session id.
 *
 * Order: live projection snapshot -> cached projection -> `sessionTitle.get` -> ''.
 * @param ctx - host context exposing optional services through `get(name)`
 * @param sessionId - session whose title to resolve
 * @returns the non-empty title, or '' when every source misses or fails
 */
export function resolveSessionTitle(ctx: SessionTitleContext | null | undefined, sessionId: string): string {
  const id = String(sessionId ?? '').trim()
  if (!ctx || typeof ctx.get !== 'function' || !id) return ''
  let session: unknown = null
  try {
    const sessions = ctx.get('sessions') as { get?: (id: string) => unknown } | null | undefined
    if (sessions && typeof sessions.get === 'function') session = sessions.get(id)
    const projections = ctx.get('sessionProjections') as {
      snapshot?: (session: unknown, keys: string[]) => unknown
    } | null | undefined
    if (session && projections && typeof projections.snapshot === 'function') {
      const snapshot = projections.snapshot(session, ['title']) as { values?: { title?: unknown } } | null | undefined
      const title = readTitle(snapshot?.values?.title)
      if (title) return title
    }
  } catch {
    // A failed live read falls through to the cache.
  }
  try {
    const projections = ctx.get('sessionProjections') as {
      getProjectionsFromCache?: (header: { id: string }, keys: string[], options: { acceptLowerFormatVersion: boolean }) => unknown
    } | null | undefined
    if (projections && typeof projections.getProjectionsFromCache === 'function') {
      const cached = projections.getProjectionsFromCache({ id }, ['title'], { acceptLowerFormatVersion: true }) as
        | { values?: { title?: unknown } }
        | null
        | undefined
      const title = readTitle(cached?.values?.title)
      if (title) return title
    }
  } catch {
    // A failed cache read falls through to sessionTitle.
  }
  try {
    const service = ctx.get('sessionTitle') as { get?: (session: unknown) => unknown } | null | undefined
    if (service && typeof service.get === 'function') {
      const title = readTitle(service.get(session))
      if (title) return title
    }
  } catch {
    // Title lookup is best-effort; callers fall back to the session id.
  }
  return ''
}
