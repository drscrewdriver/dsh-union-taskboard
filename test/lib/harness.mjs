import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeDb, openDb } from '../../src/db.js'

/** Fresh temporary directory, removed by `cleanup()`. */
export function tempDir(prefix = 'utb-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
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

/** Context stub for `apply()`-level tests. */
export function mockHost(options = {}) {
  const registered = []
  const tools = {
    registered,
    register(definition, registrationOptions) {
      registered.push({ definition, registrationOptions })
      return () => {
        const index = registered.findIndex(entry => entry.definition === definition)
        if (index >= 0) registered.splice(index, 1)
      }
    },
  }
  const webServer = mockWebServer({ origin: options.origin })
  const effects = []
  let anchor = options.anchor ?? null
  const agents = options.agents ?? []
  const ctx = {
    tools,
    webServer,
    get(name) {
      if (name === 'agents') return { list: () => agents }
      // The anchor service is resolved through `get`, so it can be swapped at
      // runtime — that is exactly the late-load ordering we need to test.
      if (name === 'progressAnchor') return anchor
      if (name === 'webServer') return webServer
      return null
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
