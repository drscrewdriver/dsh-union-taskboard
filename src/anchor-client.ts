import { probeAnchor } from './capability.js'
import type { AnchorProbe, ProbeOptions } from './capability.js'

/** The fetch slice the HTTP fallback uses. */
export type AnchorFetch = (
  input: string,
  init?: { method?: string; signal?: unknown },
) => Promise<{ ok?: boolean; status?: number; json?: () => Promise<unknown> } | null | undefined>

/** The in-process progress-union anchor service slice. */
export interface ProgressAnchorService {
  get?: (sessionId: string) => unknown
  list?: () => unknown
  subscribe?: (listener: () => void, sessionId: string) => unknown
}

/** The host-context slice the client resolves the service from. */
export interface AnchorClientContext {
  get?: (name: string) => unknown
}

export interface AnchorClientOptions {
  ctx?: AnchorClientContext | null
  baseUrl?: string | null
  fetchImpl?: AnchorFetch | null
  timeoutMs?: number | string | null
  mode?: string
}

/** One entry of `list()`: the session id and its anchor. */
export interface AnchorEntry {
  sessionId: string
  anchor: unknown
}

export interface AnchorClient {
  mode: string
  get(sessionId: unknown): Promise<unknown>
  list(): Promise<AnchorEntry[]>
  subscribe(listener: () => void, sessionId: string): () => void
}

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
export function createAnchorClient(options: AnchorClientOptions = {}): AnchorClient {
  const ctx = options.ctx
  const fetchImpl = (options.fetchImpl || globalThis.fetch) as AnchorFetch | undefined
  const timeoutMs = Number(options.timeoutMs) || 1500
  const baseUrl = options.baseUrl ? String(options.baseUrl).replace(/\/+$/, '') : ''
  let service: ProgressAnchorService | null = null
  try {
    service = ctx && typeof ctx.get === 'function' ? (ctx.get('progressAnchor') as ProgressAnchorService | null) : null
  } catch {
    service = null
  }
  const mode = options.mode || (service && typeof service.get === 'function' ? 'service' : baseUrl ? 'http' : 'absent')

  async function httpJson(pathname: string): Promise<Record<string, unknown> | null> {
    if (typeof fetchImpl !== 'function') return null
    try {
      const response = await fetchImpl(`${baseUrl}${pathname}`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) })
      if (!response || !response.ok) return null
      return (await (response.json ? response.json() : null)) as Record<string, unknown> | null
    } catch {
      return null
    }
  }

  return {
    mode,
    /** One session's anchor, or null when unavailable/unknown. */
    async get(sessionId: unknown): Promise<unknown> {
      const id = String(sessionId ?? '').trim()
      if (!id) return null
      if (mode === 'service') {
        try {
          const anchor = service?.get ? service.get(id) : null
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
    async list(): Promise<AnchorEntry[]> {
      if (mode === 'service') {
        try {
          const anchors = service?.list ? service.list() : []
          if (Array.isArray(anchors)) {
            return anchors.map(entry => ({
              sessionId: entry && (entry.sessionId || entry.id) ? String(entry.sessionId || entry.id) : '',
              anchor: entry && entry.anchor ? entry.anchor : entry,
            }))
          }
          if (anchors && typeof anchors === 'object') {
            return Object.entries(anchors as Record<string, unknown>).map(([sessionId, anchor]) => ({ sessionId, anchor }))
          }
          return []
        } catch {
          return []
        }
      }
      if (mode === 'http') {
        const body = await httpJson('/progress-union/anchors')
        const entries = body && Array.isArray(body.anchors) ? (body.anchors as Array<Record<string, unknown>>) : []
        return entries.map(entry => ({ sessionId: String(entry.sessionId ?? ''), anchor: entry.anchor ?? entry }))
      }
      return []
    },
    /** Subscribe to anchor notifications for one session; returns an unsubscribe. */
    subscribe(listener: () => void, sessionId: string): () => void {
      if (mode !== 'service' || !service || typeof service.subscribe !== 'function') return () => {}
      try {
        const off = service.subscribe(listener, sessionId)
        return typeof off === 'function' ? (off as () => void) : () => {}
      } catch {
        return () => {}
      }
    },
  }
}

/**
 * Resolve the anchor capability and a client in one step.
 * @param ctx - host context
 * @param options - probe/client options
 * @returns `{capability, client}`
 */
export async function createAnchorClientFor(
  ctx: AnchorClientContext | null | undefined,
  options: AnchorClientOptions & ProbeOptions = {},
): Promise<{ capability: AnchorProbe; client: AnchorClient }> {
  const capability = await probeAnchor(ctx, options)
  return { capability, client: createAnchorClient({ ...options, ctx, mode: capability.mode }) }
}
