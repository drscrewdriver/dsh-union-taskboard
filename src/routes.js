import fs from 'node:fs'
import path from 'node:path'
import { maxCursor, readEvents } from './ledger.js'
import { applyWrite, cardWithBindings } from './writes.js'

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

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

function methodNotAllowed(res, allow) {
  res.writeHead(405, { allow })
  res.end()
}

function queryOf(req) {
  try {
    return new URL(req.url || '/', 'http://localhost')
  } catch {
    return new URL('http://localhost')
  }
}

function intParam(url, name, fallback, min, max) {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return { ok: true, value: fallback }
  if (!/^\d+$/.test(raw.trim())) return { ok: false }
  const value = Number(raw.trim())
  if (!Number.isFinite(value)) return { ok: false }
  return { ok: true, value: Math.min(max, Math.max(min, value)) }
}

async function readJson(req, limit = 64 * 1024) {
  if (req && req.body !== undefined) return req.body
  const chunks = []
  let size = 0
  await new Promise((resolve, reject) => {
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体超过 64 KiB'), { code: 'BODY_TOO_LARGE' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', resolve)
    req.on('error', reject)
  })
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { code: 'INVALID_JSON' })
  }
}

function failure(error) {
  return { code: (error && error.code) || 'INTERNAL', message: String((error && error.message) || error) }
}

function guard(handler, log) {
  return (req, res) => {
    const fail = (error) => {
      log?.('warn', 'route failed', error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: failure(error) })
      else {
        try { res.end() } catch { /* the socket is already closed */ }
      }
    }
    try {
      const out = handler(req, res)
      if (out && typeof out.then === 'function') out.catch(fail)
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
export function registerRoutes(options = {}) {
  const webServer = options.webServer
  const services = options.services || {}
  const log = options.log
  if (!webServer || typeof webServer.register !== 'function') {
    log?.('warn', 'webServer 不可用，看板路由未注册')
    return () => {}
  }
  const disposers = []
  const register = (routePath, handler) => {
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
        const before = readEvents(services.db ? services.db() : null, { since: cursor.value, limit: 1 })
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
    sendJson(res, 200, { ok: true, ...sessions })
  })

  register(ROUTES.locale, (req, res) => {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
    const url = queryOf(req)
    const requested = String(url.searchParams.get('lang') || 'zh').toLowerCase()
    if (!LOCALES.includes(requested)) {
      return sendJson(res, 400, { ok: false, error: { code: 'INVALID_LANG', message: `未知语言 ${requested}`, allowed: [...LOCALES] } })
    }
    const dir = services.localeDir || ''
    const load = (lang) => {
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
    let body
    try {
      body = await readJson(req)
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failure(error) })
    }
    const op = String((body && body.op) || 'run')
    if (op === 'restore') {
      const result = services.restore
        ? services.restore(String((body && body.id) || ''))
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
    let body
    try {
      body = await readJson(req)
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: failure(error) })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { ok: false, error: { code: 'INVALID_BODY', message: '请求体必须是 JSON 对象' } })
    }
    const action = String(body.action ?? '')
    const input = { ...body, id: body.id ?? body.code ?? '', actor: String(body.actor || 'user') }
    const result = applyWrite(db, action, input)
    if (!result.ok) {
      const code = (result.error && result.error.code) || 'WRITE_FAILED'
      const status = CONFLICT_CODES.includes(code) ? 409 : code === 'NOT_FOUND' ? 404 : 400
      return sendJson(res, status, {
        ok: false,
        action,
        error: result.error,
        gate: result.gate ?? null,
        missing: (result.gate && result.gate.missing) || (result.error && result.error.missing) || [],
      })
    }
    if (services.notifyWrite) services.notifyWrite(action)
    const taskId = (result.task && result.task.id) || (result.binding && result.binding.taskId) || input.id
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
