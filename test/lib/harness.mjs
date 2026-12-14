import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeDb, openDb } from '../../lib/src/db.js'

/** Fresh temporary directory, removed by `cleanup()`. */
export function tempDir(prefix = 'utb-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

/**
 * Save, then clear, the env vars that steer `anchorBaseUrl()`. Without this,
 * a test run inside a live host session (DSH_WEB_URL set) makes `apply()`
 * probe the real host over HTTP, which is slow enough to break /state reads.
 * @returns restore function putting the previous values back
 */
export function clearAnchorEnv() {
  const keys = ['DSH_UNION_TASKBOARD_ANCHOR_BASE', 'DSH_WEB_URL', 'DSH_WEB_PORT']
  const saved = {}
  for (const key of keys) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
  return () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

/** Open a ledger in a fresh temp dir. */
export async function openTestDb() {
  const dir = tempDir()
  const dbPath = path.join(dir, 'board.sqlite')
  const db = await openDb(dbPath)
  return {
    db,
    dbPath,
    dir,
    cleanup() {
      closeDb(db)
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

/**
 * Minimal webServer.register surface that keeps handlers addressable.
 * `getOrigin` is optional host surface: when `origin` is given it answers like a
 * real server and counts calls, which lets tests prove a re-probe did (or did
 * not) happen.
 */
export function mockWebServer(options = {}) {
  const routes = new Map()
  const origin = options.origin === undefined ? '' : String(options.origin)
  const stats = { originCalls: 0 }
  return {
    routes,
    stats,
    getOrigin() {
      stats.originCalls += 1
      return origin
    },
    register({ kind, path: routePath, handler }) {
      routes.set(routePath, { kind, handler })
      return () => routes.delete(routePath)
    },
  }
}

function mockResponse() {
  const chunks = []
  let status = 200
  const headers = {}
  const res = {
    headersSent: false,
    writeHead(code, values) {
      status = code
      for (const [key, value] of Object.entries(values || {})) headers[key.toLowerCase()] = value
      res.headersSent = true
    },
    write(chunk) {
      if (chunk !== undefined) chunks.push(String(chunk))
      return true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(String(chunk))
    },
    on() {},
    off() {},
  }
  return {
    res,
    read() {
      const text = chunks.join('')
      return {
        status,
        headers,
        text,
        json() {
          return JSON.parse(text || '{}')
        },
      }
    },
  }
}

/**
 * Invoke a registered route through mock request/response objects.
 * Routes registered with `guard()` swallow async failures, so the helper yields
 * one macrotask before reading the response.
 */
export async function callRoute(webServer, target, options = {}) {
  const url = new URL(target, 'http://localhost')
  const entry = webServer.routes.get(url.pathname)
  if (!entry) return { status: 404, headers: {}, text: '', json: () => ({}) }
  const req = { method: options.method || 'GET', url: target, on() {}, off() {} }
  // Handlers read req.body first, so a route can be exercised without a socket.
  if (options.body !== undefined) req.body = options.body
  const mock = mockResponse()
  entry.handler(req, mock.res)
  await new Promise(resolve => setTimeout(resolve, 25))
  return mock.read()
}

/**
 * Context stub for `apply()`-level tests.
 *
 * `options.hostShape` selects the registration surface the mock exposes:
 * - `'when'` (default): `register(def, options)` — the 0.2.2 line;
 * - `'registry'`: single-argument `register(def)` plus `include(registry)` —
 *   the 0.2.3-alpha.3+ line, where the second argument is silently ignored.
 */
export function mockHost(options = {}) {
  const registered = []
  const shape = options.hostShape === 'registry' ? 'registry' : 'when'
  const record = (definition, registrationOptions) => {
    registered.push({ definition, registrationOptions })
    return () => {
      const index = registered.findIndex(entry => entry.definition === definition)
      if (index >= 0) registered.splice(index, 1)
    }
  }
  const tools = { registered }
  if (shape === 'registry') {
    // Arity matters: `hostSupportsWhen` reads `register.length`, so the
    // registry-line mock must declare exactly one parameter like rc.1 does.
    tools.include = (registry) => {
      tools.included = registry
      return () => {
        tools.included = undefined
      }
    }
    tools.register = (definition) => record(definition, undefined)
  } else {
    // Mirror the real 0.2.2 host: `register(definition, options = {})`. The
    // default value keeps `.length` at 1, which is why `hostSupportsWhen`
    // cannot rely on arity — a mock without the default would hide that.
    tools.register = (definition, registrationOptions = {}) => record(definition, registrationOptions)
  }
  const webServer = mockWebServer({ origin: options.origin })
  const effects = []
  const listeners = new Map()
  let anchor = options.anchor ?? null
  const agents = options.agents ?? []
  /* Optional session and projection services: the ask plane is soft-read. */
  const projections = options.projections
  const agentsGet = options.agentsGet
  const ctx = {
    tools,
    webServer,
    get(name) {
      if (name === 'agents') return { list: () => agents, get: id => (agentsGet ? agentsGet(id) : undefined) }
      if (name === 'sessionProjections') return projections
      // The anchor service is resolved through `get`, so it can be swapped at
      // runtime — that is exactly the late-load ordering we need to test.
      if (name === 'progressAnchor') return anchor
      if (name === 'webServer') return webServer
      return null
    },
    on(event, listener) {
      listeners.set(event, listener)
      return () => listeners.delete(event)
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') effects.push(dispose)
      return dispose
    },
  }
  return {
    ctx,
    tools,
    webServer,
    effects,
    /** Fire a host event at the listeners the plugin registered. */
    emit(event, payload) {
      const listener = listeners.get(event)
      if (typeof listener === 'function') listener(payload)
    },
    /** Install (or remove, with `null`) the progress-union anchor service. */
    setAnchor(next) {
      anchor = next ?? null
      return anchor
    },
    disposeAll() {
      for (const dispose of effects.splice(0, effects.length)) {
        try {
          dispose()
        } catch {
          // One failing disposer must not hide the others in a teardown test.
        }
      }
    },
  }
}

/** Build a `tasks.md` body with `total` rows of which `done` are ticked. */
export function planMarkdown({ total = 3, done = 0, phase = 'Phase 1: 开工' } = {}) {
  const rows = []
  for (let index = 0; index < total; index += 1) {
    const tick = index < done ? 'x' : ' '
    rows.push(`- [${tick}] task_1.${index + 1}: 条目 ${index + 1}`)
  }
  return `# Tasks\n\n## ${phase}\n\n${rows.join('\n')}\n`
}
