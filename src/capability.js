/**
 * Capability probes for the two optional dependencies of the board: `node:sqlite`
 * (the ledger) and `progressAnchor` (live session sub-progress). Absence is a
 * degraded mode, never an exception.
 */

/** @returns `{ok, version?}` or `{ok:false, code:'SQLITE_UNAVAILABLE', reason}` */
export async function probeSqlite() {
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE probe (value INTEGER)')
    db.close()
    return { ok: true, version: process.version }
  } catch (error) {
    return { ok: false, code: 'SQLITE_UNAVAILABLE', reason: String((error && error.message) || error) }
  }
}

function serviceOf(ctx, name) {
  try {
    return ctx && typeof ctx.get === 'function' ? ctx.get(name) : null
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
export async function probeAnchor(ctx, options = {}) {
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
    return { ok: false, mode: 'absent', code: 'ANCHOR_ABSENT', reason: String((error && error.message) || error) }
  }
}

/**
 * Both probes, cached in one record for the UI and tool results.
 * @param ctx - host context
 * @param options - probe options
 * @returns `{sqlite, anchor, at}`
 */
export async function probeCapabilities(ctx, options = {}) {
  const [sqlite, anchor] = await Promise.all([probeSqlite(), probeAnchor(ctx, options)])
  return { sqlite, anchor, at: Date.now() }
}
