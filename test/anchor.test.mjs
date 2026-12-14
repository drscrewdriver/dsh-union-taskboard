import test from 'node:test'
import assert from 'node:assert/strict'
import { createAnchorClient } from '../lib/src/anchor-client.js'

const sampleAnchor = { board: { enabled: true, summary: { percent: 40, done: 2, total: 5, inFlight: 1 } }, time: { staleMin: 2, etaMin: 9, steps: 7 } }

test('service 模式：get / list / subscribe 全部走进程内服务', async () => {
  const seen = []
  const service = {
    get: sessionId => (sessionId === 's1' ? sampleAnchor : null),
    list: () => [{ sessionId: 's1', anchor: sampleAnchor }, { sessionId: 's2', anchor: sampleAnchor }],
    subscribe(listener, sessionId) {
      seen.push(sessionId)
      return () => { seen.push('off:' + sessionId) }
    },
  }
  const client = createAnchorClient({ ctx: { get: name => (name === 'progressAnchor' ? service : null) } })
  assert.equal(client.mode, 'service')
  assert.deepEqual(await client.get('s1'), sampleAnchor)
  assert.equal(await client.get('nope'), null)
  const list = await client.list()
  assert.deepEqual(list.map(entry => entry.sessionId), ['s1', 's2'])
  const off = client.subscribe(() => {}, 's1')
  off()
  assert.deepEqual(seen, ['s1', 'off:s1'])
})

test('http 模式：成功返回锚点，非 2xx / 抛错都返回 null 而不抛', async () => {
  const ok = createAnchorClient({
    mode: 'http',
    baseUrl: 'http://127.0.0.1:1/',
    fetchImpl: async () => ({ ok: true, json: async () => ({ anchor: sampleAnchor }) }),
  })
  assert.deepEqual(await ok.get('s1'), sampleAnchor)

  const notFound = createAnchorClient({ mode: 'http', baseUrl: 'http://x', fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })
  assert.equal(await notFound.get('s1'), null)

  const boom = createAnchorClient({ mode: 'http', baseUrl: 'http://x', timeoutMs: 5, fetchImpl: async () => { throw new Error('aborted') } })
  assert.equal(await boom.get('s1'), null)
  assert.deepEqual(await boom.list(), [])
})

test('缺席模式：get 返回 null、list 空、subscribe 返回可用 noop，绝不抛', async () => {
  const client = createAnchorClient({ mode: 'absent' })
  assert.equal(client.mode, 'absent')
  assert.equal(await client.get('s1'), null)
  assert.deepEqual(await client.list(), [])
  const off = client.subscribe(() => {}, 's1')
  assert.equal(typeof off, 'function')
  off()
})
