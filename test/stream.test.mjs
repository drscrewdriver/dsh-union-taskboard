import test from 'node:test'
import assert from 'node:assert/strict'
import { createStreamHub } from '../lib/src/stream.js'

function mockRes() {
  const chunks = []
  const listeners = new Map()
  return {
    chunks,
    headers: {},
    writeHead(code, values) {
      this.status = code
      Object.assign(this.headers, values || {})
    },
    write(chunk) {
      if (chunk !== undefined) chunks.push(String(chunk))
      return true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(String(chunk))
      this.ended = true
    },
    on(name, listener) { listeners.set(name, listener) },
    off(name) { listeners.delete(name) },
    fire(name) { const listener = listeners.get(name); if (listener) listener() },
  }
}

test('首帧是快照，帧格式为 event: snapshot + JSON', () => {
  const hub = createStreamHub({ getSnapshot: () => ({ ok: true, viewRev: 3 }) })
  const res = mockRes()
  hub.addClient(res, { on() {}, off() {} })
  const text = res.chunks.join('')
  assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8')
  assert.match(text, /^retry: 5000\n\n/)
  assert.match(text, /event: snapshot\ndata: \{.*"viewRev":3.*\}\n\n/)
  assert.equal(hub.clientCount, 1)
  hub.dispose()
  assert.equal(hub.clientCount, 0)
})

test('帧节流：一串写入只发一帧，且不超过 1/throttleMs', async () => {
  let frames = 0
  const hub = createStreamHub({
    getSnapshot: () => { frames += 1; return { ok: true, viewRev: frames } },
    throttleMs: 100,
  })
  const res = mockRes()
  hub.addClient(res, { on() {}, off() {} })
  const baseline = res.chunks.length
  hub.broadcast()
  hub.broadcast()
  hub.broadcast()
  await new Promise(resolve => setTimeout(resolve, 160))
  const written = res.chunks.slice(baseline)
  assert.equal(written.filter(chunk => chunk.startsWith('event: snapshot')).length, 1, '三次广播必须合并成一帧')
  hub.dispose()
})

test('并发上限：超限返回 null，路由据此回 503', () => {
  const hub = createStreamHub({ getSnapshot: () => ({ ok: true }), maxClients: 1 })
  assert.ok(hub.addClient(mockRes(), { on() {}, off() {} }))
  assert.equal(hub.addClient(mockRes(), { on() {}, off() {} }), null)
  assert.equal(hub.clientCount, 1)
  hub.dispose()
})

test('断开清理：req close 与 dispose 都回收客户端并停心跳', async () => {
  const hub = createStreamHub({ getSnapshot: () => ({ ok: true }), heartbeatMs: 1000 })
  const res = mockRes()
  const req = { on(name, listener) { if (name === 'close') req.closeListener = listener }, off() {} }
  hub.addClient(res, req)
  assert.equal(hub.clientCount, 1)
  req.closeListener()
  assert.equal(hub.clientCount, 0)

  const second = mockRes()
  hub.addClient(second, { on() {}, off() {} })
  hub.dispose()
  assert.equal(hub.clientCount, 0)
  assert.equal(second.ended, true)
})
