/**
 * Capability probes for the two optional dependencies of the board: `node:sqlite`
 * (the ledger) and `progressAnchor` (live session sub-progress). Absence is a
 * degraded mode, never an exception.
 */

export interface SqliteProbeOk {
  ok: true
  version: string
}

export interface SqliteProbeMissing {
  ok: false
  code: 'SQLITE_UNAVAILABLE'
  reason: string
}

export type SqliteProbe = SqliteProbeOk | SqliteProbeMissing

export type AnchorMode = 'service' | 'http' | 'absent'

export interface AnchorProbeOk {
  ok: true
  mode: 'service' | 'http'
}

export interface AnchorProbeMissing {
  ok: false
  mode: 'absent'
  code: 'ANCHOR_ABSENT'
  reason: string
}

export type AnchorProbe = AnchorProbeOk | AnchorProbeMissing

export interface ProbeOptions {
  baseUrl?: string | null
  fetchImpl?: ((input: string, init?: { method?: string; signal?: AbortSignal }) => Promise<{ status: number; ok?: boolean }>) | null
  timeoutMs?: number | string | null
}

/** The host context slice the probes touch: `ctx.get(name)`. */
export interface ProbeContext {
  get?: (name: string) => unknown
}

export interface CapabilityRecord {
  sqlite: { ok: boolean; code?: string; version?: string; reason?: string }
  anchor: { ok: boolean; mode: AnchorMode; code?: string; reason?: string }
  at: number
}

/** @returns `{ok, version?}` or `{ok:false, code:'SQLITE_UNAVAILABLE', reason}` */
export async function probeSqlite(): Promise<SqliteProbe> {
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE probe (value INTEGER)')
    db.close()
    return { ok: true, version: process.version }
  } catch (error) {
    const reason = String((error && (error as Error).message) || error)
    return { ok: false, code: 'SQLITE_UNAVAILABLE', reason }
  }
}

function serviceOf(ctx: ProbeContext | null | undefined, name: string): { get?: () => unknown } | null {
  try {
    return ctx && typeof ctx.get === 'function' ? (ctx.get(name) as { get?: () => unknown } | null) : null
  } catch {
    return null
  }
}

/**
 * Locate the read-only anchor plane: in-process service first, HTTP route second.
 * @param ctx - host context
 * @param options - `{baseUrl?, fetchImpl?, timeoutMs?}`
 * @returns `{ok, mode:'service'|'http'|'absent', code?, reason?}`
 */
export async function probeAnchor(ctx: ProbeContext | null | undefined, options: ProbeOptions = {}): Promise<AnchorProbe> {
  const service = serviceOf(ctx, 'progressAnchor')
  if (service && typeof service.get === 'function') return { ok: true, mode: 'service' }
  const baseUrl = options.baseUrl ? String(options.baseUrl).replace(/\/+$/, '') : ''
  const fetchImpl = options.fetchImpl || globalThis.fetch
  if (!baseUrl || typeof fetchImpl !== 'function') {
    return { ok: false, mode: 'absent', code: 'ANCHOR_ABSENT', reason: '既没有 progressAnchor 服务也没有可达的 HTTP 路由' }
  }
  try {
    const response = await fetchImpl(`${baseUrl}/progress-union/anchor?sessionId=probe`, {
      method: 'GET',
      signal: AbortSignal.timeout(Number(options.timeoutMs) || 1500),
    })
    if (response.status === 404) {
      return { ok: false, mode: 'absent', code: 'ANCHOR_ABSENT', reason: 'progress-union 锚点路由 404' }
    }
    return { ok: true, mode: 'http' }
  } catch (error) {
    const reason = String((error && (error as Error).message) || error)
    return { ok: false, mode: 'absent', code: 'ANCHOR_ABSENT', reason }
  }
}

/**
 * Both probes, cached in one record for the UI and tool results.
 * @param ctx - host context
 * @param options - probe options
 * @returns `{sqlite, anchor, at}`
 */
export async function probeCapabilities(ctx: ProbeContext | null | undefined, options: ProbeOptions = {}): Promise<CapabilityRecord> {
  const [sqlite, anchor] = await Promise.all([probeSqlite(), probeAnchor(ctx, options)])
  return { sqlite, anchor, at: Date.now() }
}
