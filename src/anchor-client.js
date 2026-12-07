import { probeAnchor } from './capability.js'

/**
 * Read-only client for the progress-union anchor plane.
 *
 * The in-process service is zero-I/O; the HTTP fallback is for hosts where the
 * board runs without that service. `subscribe` has snapshot semantics upstream
 * (a wildcard subscription only covers sessions known at call time), so callers
 * re-subscribe per known session and keep a `list()` fallback.
 *
 * @param options - `{ctx?, baseUrl?, fetchImpl?, timeoutMs?, mode?}`
 * @returns `{mode, get(sessionId), list(), subscribe(listener, sessionId)}`
 */
export function createAnchorClient(options = {}) {
  const ctx = options.ctx
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const timeoutMs = Number(options.timeoutMs) || 1500
  const baseUrl = options.baseUrl ? String(options.baseUrl).replace(/\/+$/, '') : ''
  let service = null
  try {
    service = ctx && typeof ctx.get === 'function' ? ctx.get('progressAnchor') : null
  } catch {
    service = null
  }
  const mode = options.mode || (service && typeof service.get === 'function' ? 'service' : baseUrl ? 'http' : 'absent')

  async function httpJson(pathname) {
    if (typeof fetchImpl !== 'function') return null
    try {
      const response = await fetchImpl(`${baseUrl}${pathname}`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) })
      if (!response || !response.ok) return null
      return await response.json()
    } catch {
      return null
    }
  }

  return {
    mode,
    /** One session's anchor, or null when unavailable/unknown. */
    async get(sessionId) {
      const id = String(sessionId ?? '').trim()
      if (!id) return null
      if (mode === 'service') {
        try {
          const anchor = service.get(id)
          return anchor ?? null
        } catch {
          return null
        }
      }
      if (mode === 'http') {
        const body = await httpJson(`/progress-union/anchor?sessionId=${encodeURIComponent(id)}`)
        return body && body.anchor ? body.anchor : null
      }
      return null
    },
    /** Every known anchor as `[{sessionId, anchor}]`. */
    async list() {
      if (mode === 'service') {
        try {
          const anchors = typeof service.list === 'function' ? service.list() : []
          if (Array.isArray(anchors)) {
            return anchors.map(entry => ({ sessionId: entry && (entry.sessionId || entry.id) ? String(entry.sessionId || entry.id) : '', anchor: entry && entry.anchor ? entry.anchor : entry }))
          }
          if (anchors && typeof anchors === 'object') {
            return Object.entries(anchors).map(([sessionId, anchor]) => ({ sessionId, anchor }))
          }
          return []
        } catch {
          return []
        }
      }
      if (mode === 'http') {
        const body = await httpJson('/progress-union/anchors')
        const entries = body && Array.isArray(body.anchors) ? body.anchors : []
        return entries.map(entry => ({ sessionId: String(entry.sessionId ?? ''), anchor: entry.anchor ?? entry }))
      }
      return []
    },
    /** Subscribe to anchor notifications for one session; returns an unsubscribe. */
    subscribe(listener, sessionId) {
      if (mode !== 'service' || typeof service.subscribe !== 'function') return () => {}
      try {
        const off = service.subscribe(listener, sessionId)
        return typeof off === 'function' ? off : () => {}
      } catch {
        return () => {}
      }
    },
  }
}

/** Resolve the anchor capability and a client in one step. */
export async function createAnchorClientFor(ctx, options = {}) {
  const capability = await probeAnchor(ctx, options)
  return { capability, client: createAnchorClient({ ...options, ctx, mode: capability.mode }) }
}
