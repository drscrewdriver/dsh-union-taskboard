import fs from 'node:fs'
import path from 'node:path'
import { maxCursor, readEvents } from './ledger.js'
import type { EventRow, TaskView } from './ledger.js'
import type { SqliteDatabase } from './db.js'
import { applyWrite, cardWithBindings } from './writes.js'
import type { WriteError, WriteResult } from './writes.js'
import type { LiveView } from './live.js'
import type { StreamHub } from './stream.js'

/**
 * Frozen route names. Once 0.1.0 ships these strings never change; new
 * capabilities add routes, they do not rename these.
 */
export const ROUTES = Object.freeze({
  base: '/union-taskboard',
  state: '/union-taskboard/state',
  events: '/union-taskboard/events',
  plans: '/union-taskboard/plans',
  sessions: '/union-taskboard/sessions',
  locale: '/union-taskboard/locale',
  stream: '/union-taskboard/stream',
  scan: '/union-taskboard/scan',
  archive: '/union-taskboard/archive',
  task: '/union-taskboard/task',
  proposals: '/union-taskboard/proposals',
})

/** Gate rejections answer 409 with `missing[]`; malformed input answers 400. */
const CONFLICT_CODES = Object.freeze([
  'GATE_REJECTED',
  'STAGE_SKIP',
  'STAGE_BACKWARD',
  'FORCE_HUMAN_ONLY',
  'HUMAN_ONLY',
  'CONFLICT',
  'DUPLICATE_PLAN',
])

/** Languages with a shipped dictionary. Chinese is the source of truth. */
export const LOCALES = Object.freeze(['zh', 'en', 'ja', 'ko', 'fr', 'de', 'it', 'ru', 'es', 'pt'])

/** The request surface routes read; body is pre-parsed by the harness. */
export interface RouteRequest {
  method?: string
  url?: string
  body?: unknown
  on?: (event: string, listener: (...args: never[]) => void) => unknown
  off?: (event: string, listener: (...args: never[]) => void) => unknown
}

/** The response surface routes write to (a node response in production). */
export interface RouteResponse {
  headersSent?: boolean
  writeHead(status: number, headers: Record<string, string>): void
  write(chunk: string): unknown
  end(chunk?: string): void
}

/** One registered handler; async handlers are wrapped by `guard`. */
export type RouteHandler = (req: RouteRequest, res: RouteResponse) => void | Promise<void>

/** The web-server slice routes register against. */
export interface RouteWebServer {
  register(spec: { kind: 'exact'; path: string; handler: (req: RouteRequest, res: RouteResponse) => void }): () => void
}

/** A readiness/scan summary as the routes forward it. */
export interface SummaryLike {
  ok?: boolean
  code?: string
  [field: string]: unknown
}

/** The capability record /state reads (only the anchor mode is touched). */
export interface CapabilityLike {
  anchor?: { mode?: string } | null
  [field: string]: unknown
}

/** A run/restore result from the archive face. */
export interface ArchiveResult {
  ok: boolean
  error?: WriteError | null
  task?: unknown
}

/**
 * Lazy services the host half hands in. Every getter is optional: a route whose
 * dependency is missing degrades with its documented status, never by throwing.
 */
export interface RouteServices {
  db?: () => SqliteDatabase | null
  live?: () => LiveView | null
  stream?: () => StreamHub | null
  capability?: () => CapabilityLike | null
  listPlans?: () => unknown[]
  lastScan?: () => unknown
  listSessions?: () => Promise<unknown> | unknown
  scan?: (reason: string) => SummaryLike
  archiveNow?: (reason: string) => SummaryLike
  restore?: (id: string) => ArchiveResult
  viewRev?: () => number
  waitFor?: (cursor: number, timeoutMs: number) => Promise<unknown>
  reprobeAnchor?: () => Promise<unknown>
  ask?: () => unknown
  watchRows?: () => unknown[]
  liveSessions?: () => unknown
  anchorMode?: () => string
  localeDir?: string
  proposalsEnabled?: () => boolean
  proposals?: () => unknown[]
  notifyWrite?: (action: string) => void
  lastArchive?: () => unknown
}

export interface RegisterRoutesOptions {
  webServer?: RouteWebServer | null
  services?: RouteServices
  log?: (level: 'warn' | 'info' | 'error', message: string, detail?: unknown) => void
}

type IntParam = { ok: true; value: number } | { ok: false }

function sendJson(res: RouteResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

function methodNotAllowed(res: RouteResponse, allow: string): void {
  res.writeHead(405, { allow })
  res.end()
}

function queryOf(req: RouteRequest): URL {
  try {
    return new URL(req.url || '/', 'http://localhost')
  } catch {
    return new URL('http://localhost')
  }
}

function intParam(url: URL, name: string, fallback: number, min: number, max: number): IntParam {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return { ok: true, value: fallback }
  if (!/^\d+$/.test(raw.trim())) return { ok: false }
  const value = Number(raw.trim())
  if (!Number.isFinite(value)) return { ok: false }
  return { ok: true, value: Math.min(max, Math.max(min, value)) }
}

async function readJson(req: RouteRequest, limit = 64 * 1024): Promise<unknown> {
  if (req && req.body !== undefined) return req.body
  const chunks: Buffer[] = []
  let size = 0
  const on = req && typeof req.on === 'function'
    ? req.on as (this: RouteRequest, event: string, listener: (...args: never[]) => void) => unknown
    : null
  if (!on) throw Object.assign(new Error('请求体不可读'), { code: 'BODY_UNREADABLE' })
  await new Promise<void>((resolve, reject) => {
    on.call(req, 'data', ((chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体超过 64 KiB'), { code: 'BODY_TOO_LARGE' }))
        return
      }
      chunks.push(chunk)
    }) as never)
    on.call(req, 'end', (() => { resolve() }) as never)
    on.call(req, 'error', ((error: Error) => { reject(error) }) as never)
  })
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { code: 'INVALID_JSON' })
  }
}

function failure(error: unknown): { code: string; message: string } {
  const typed = error as { code?: string; message?: string } | null
  return { code: typed?.code || 'INTERNAL', message: String(typed?.message ?? error) }
}

function guard(
  handler: RouteHandler,
  log: RegisterRoutesOptions['log'],
): (req: RouteRequest, res: RouteResponse) => void {
  return (req: RouteRequest, res: RouteResponse) => {
    const fail = (error: unknown) => {
      log?.('warn', 'route failed', error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: failure(error) })
      else {
        try { res.end() } catch { /* the socket is already closed */ }
      }
    }
    try {
      const out = handler(req, res)
      if (out && typeof (out as Promise<void>).then === 'function') (out as Promise<void>).catch(fail)
    } catch (error) {
      fail(error)
    }
  }
}

/**
 * Register the board's HTTP surface. Read-only except `POST /scan`, which imports
 * `.agents/plans` into the ledger (the only write the board performs on its own
 * initiative).
 *
 * @param options - `{webServer, services, log?}` where `services` exposes lazy
 * getters: `db()`, `live()`, `stream()`, `capability()`, `listPlans()`,
 * `lastScan()`, `listSessions()`, `scan()`, `localeDir`
 * @returns dispose function for every registered route
 */
export function registerRoutes(options: RegisterRoutesOptions = {}): () => void {
  const webServer = options.webServer || null
  const services: RouteServices = options.services || {}
  const log = options.log
  if (!webServer || typeof webServer.register !== 'function') {
    log?.('warn', 'webServer 不可用，看板路由未注册')
    return () => {}
  }
  const disposers: Array<(() => void) | undefined> = []
  const register = (routePath: string, handler: RouteHandler): void => {
    disposers.push(webServer.register({ kind: 'exact', path: routePath, handler: guard(handler, log) }))
  }

  register(ROUTES.state, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const live = services.live ? services.live() : null
    if (!live) return sendJson(res, 503, { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: '账本未打开' } })
    const url = queryOf(req)
    const cursor = intParam(url, 'cursor', 0, 0, Number.MAX_SAFE_INTEGER)
    const limit = intParam(url, 'limit', 200, 1, 500)
    if (!cursor.ok || !limit.ok) return sendJson(res, 400, { ok: false, error: { code: 'INVALID_PARAM', message: 'cursor/limit 必须是非负整数' } })
    const waitMs = intParam(url, 'waitMs', 0, 0, 25000)
    if (!waitMs.ok) return sendJson(res, 400, { ok: false, error: { code: 'INVALID_PARAM', message: 'waitMs 必须是 0..25000 的整数' } })
    const handler = async () => {
      if (waitMs.value > 0 && services.waitFor) {
        const before = readEvents((services.db ? services.db() : null) as unknown as SqliteDatabase, { since: cursor.value, limit: 1 })
        if (before.length === 0) await services.waitFor(cursor.value, waitMs.value)
      }
      // The anchor plane can appear after this plugin loaded, so a read is the
      // one moment worth re-probing: the board repaints right after it anyway.
      if (services.reprobeAnchor && services.capability) {
        const capability = services.capability()
        if (capability && capability.anchor && capability.anchor.mode === 'absent') {
          try {
            await services.reprobeAnchor()
          } catch {
            // A failed probe must never fail the state read.
          }
        }
      }
      if (services.ask) {
        /* Read the pending-question plane first, so `cards[].ask`,
           `execution.sessions[].ask` and `asks` describe the same instant. */
        try { services.ask() } catch { /* a read failure must not fail /state */ }
      }
      const payload = live.state({ cursor: cursor.value, limit: limit.value, capability: services.capability ? services.capability() : null })
      sendJson(res, 200, {
        ...payload,
        waitMs: waitMs.value,
        timedOut: waitMs.value > 0 && payload.events.length === 0,
        plans: services.lastScan ? services.lastScan() : null,
        watch: services.watchRows ? services.watchRows() : [],
        sessions: services.liveSessions ? services.liveSessions() : { mode: services.anchorMode ? services.anchorMode() : 'absent', sessions: [] },
        archive: services.lastArchive ? services.lastArchive() : null,
      })
    }
    return handler()
  })

  register(ROUTES.proposals, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const enabled = services.proposalsEnabled ? services.proposalsEnabled() !== false : true
    const proposals = enabled && services.proposals ? services.proposals() : []
    sendJson(res, 200, { ok: true, enabled, readonly: true, proposals })
  })

  register(ROUTES.events, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const db = services.db ? services.db() : null
    if (!db) return sendJson(res, 503, { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: '账本未打开' } })
    const url = queryOf(req)
    const since = intParam(url, 'since', 0, 0, Number.MAX_SAFE_INTEGER)
    const limit = intParam(url, 'limit', 200, 1, 500)
    if (!since.ok || !limit.ok) return sendJson(res, 400, { ok: false, error: { code: 'INVALID_PARAM', message: 'since/limit 必须是非负整数' } })
    sendJson(res, 200, { ok: true, cursor: maxCursor(db), events: readEvents(db, { since: since.value, limit: limit.value }) })
  })

  register(ROUTES.plans, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const plans = services.listPlans ? services.listPlans() : []
    sendJson(res, 200, { ok: true, plans })
  })

  register(ROUTES.sessions, async (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const sessions = services.listSessions ? await services.listSessions() : { mode: 'absent', sessions: [] }
    sendJson(res, 200, { ok: true, ...(sessions as Record<string, unknown>) })
  })

  register(ROUTES.locale, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const url = queryOf(req)
    const requested = String(url.searchParams.get('lang') || 'zh').toLowerCase()
    if (!(LOCALES as readonly string[]).includes(requested)) {
      return sendJson(res, 400, { ok: false, error: { code: 'INVALID_LANG', message: `未知语言 ${requested}`, allowed: [...LOCALES] } })
    }
    const dir = services.localeDir || ''
    const load = (lang: string): unknown => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, `${lang}.json`), 'utf8'))
      } catch {
        return null
      }
    }
    const dict = load(requested) ?? load('zh') ?? load('en')
    if (!dict) return sendJson(res, 404, { ok: false, error: { code: 'LOCALE_MISSING', message: '没有可用的语言包' } })
    sendJson(res, 200, { ok: true, lang: requested, dict })
  })

  register(ROUTES.stream, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const hub = services.stream ? services.stream() : null
    if (!hub) return sendJson(res, 503, { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: '账本未打开' } })
    const client = hub.addClient(res, req)
    if (!client) {
      sendJson(res, 503, { ok: false, error: { code: 'SSE_LIMIT', message: 'SSE 连接数已达上限' } })
    }
  })

  register(ROUTES.scan, (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    const summary = services.scan ? services.scan('http') : { ok: false, code: 'NO_SCANNER' }
    if (summary && summary.ok === false) {
      return sendJson(res, summary.code === 'SQLITE_UNAVAILABLE' ? 503 : 400, { ok: false, summary })
    }
    sendJson(res, 200, { ok: true, summary, viewRev: services.viewRev ? services.viewRev() : null })
  })

  /**
   * Archive (or restore) aged-out done cards. `run` moves every card past the
   * window into `<workspace>/.archive/`; `restore` puts one back under
   * `.agents/plans/`. Both are explicit user actions, never implicit reads.
   */
  register(ROUTES.archive, async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    let body: unknown
    try {
      body = await readJson(req)
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failure(error) })
    }
    const op = String(((body as Record<string, unknown> | null)?.op) || 'run')
    if (op === 'restore') {
      const id = String(((body as Record<string, unknown> | null)?.id) || '')
      const result = services.restore
        ? services.restore(id)
        : { ok: false, error: { code: 'NO_ARCHIVER', message: '归档不可用' } }
      if (!result.ok) {
        const code = (result.error && result.error.code) || 'ARCHIVE_FAILED'
        return sendJson(res, code === 'NOT_FOUND' ? 404 : 400, { ok: false, error: result.error })
      }
      return sendJson(res, 200, { ok: true, task: result.task })
    }
    const summary = services.archiveNow ? services.archiveNow('http') : { ok: false, code: 'NO_ARCHIVER' }
    if (summary && summary.ok === false) return sendJson(res, 503, { ok: false, summary })
    sendJson(res, 200, { ok: true, summary, viewRev: services.viewRev ? services.viewRev() : null })
  })

  register(ROUTES.task, async (req, res) => {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    const db = services.db ? services.db() : null
    if (!db) return sendJson(res, 503, { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: '账本未打开' } })
    let body: unknown
    try {
      body = await readJson(req)
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failure(error) })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { ok: false, error: { code: 'INVALID_BODY', message: '请求体必须是 JSON 对象' } })
    }
    const record = body as Record<string, unknown>
    const action = String(record.action ?? '')
    const input = { ...record, id: record.id ?? record.code ?? '', actor: String(record.actor || 'user') }
    const result: WriteResult = applyWrite(db, action, input)
    if (!result.ok) {
      const code = (result.error && result.error.code) || 'WRITE_FAILED'
      const status = (CONFLICT_CODES as readonly string[]).includes(code) ? 409 : code === 'NOT_FOUND' ? 404 : 400
      const gateMissing = result.gate && Array.isArray(result.gate.missing) ? result.gate.missing : []
      const errorMissing = result.error && Array.isArray(result.error.missing) ? result.error.missing : []
      const missing = gateMissing.length > 0
        ? gateMissing
        : errorMissing.length > 0
          ? errorMissing
          : result.error ? [{ field: code, why: result.error.message || '写入被拒绝' }] : []
      return sendJson(res, status, {
        ok: false,
        action,
        error: result.error,
        gate: result.gate ?? null,
        missing,
      })
    }
    if (services.notifyWrite) services.notifyWrite(action)
    const taskId = (result.task as TaskView | undefined)?.id || (result.binding as Record<string, unknown> | undefined)?.taskId || input.id
    sendJson(res, 200, {
      ok: true,
      action,
      task: cardWithBindings(db, taskId),
      binding: result.binding ?? null,
      existed: result.existed === true,
      removed: result.removed === true,
      changed: result.changed ?? [],
      gate: result.gate ?? null,
      cursor: result.cursor ?? null,
      viewRev: services.viewRev ? services.viewRev() : null,
    })
  })

  return () => {
    const pending = disposers.splice(0, disposers.length)
    for (const dispose of pending) {
      try { dispose?.() } catch (error) { log?.('warn', 'route dispose failed', error) }
    }
  }
}
