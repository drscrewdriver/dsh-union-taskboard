import test from 'node:test'
import assert from 'node:assert/strict'
import { probeAnchor, probeCapabilities, probeSqlite } from '../lib/src/capability.js'

test('本机 node:sqlite 可用', async () => {
  const result = await probeSqlite()
  assert.equal(result.ok, true)
  assert.match(result.version, /^v22|^v23|^v24/)
})

test('anchor 三态：service / http / absent', async () => {
  const serviceCtx = { get: name => (name === 'progressAnchor' ? { get: () => ({ ok: true }) } : null) }
  assert.deepEqual(await probeAnchor(serviceCtx), { ok: true, mode: 'service' })

  const http = await probeAnchor({ get: () => null }, {
    baseUrl: 'http://127.0.0.1:9',
    fetchImpl: async () => ({ status: 200, ok: true }),
  })
  assert.equal(http.ok, true)
  assert.equal(http.mode, 'http')

  const notFound = await probeAnchor({ get: () => null }, {
    baseUrl: 'http://127.0.0.1:9',
    fetchImpl: async () => ({ status: 404, ok: false }),
  })
  assert.equal(notFound.ok, false)
  assert.equal(notFound.code, 'ANCHOR_ABSENT')

  const noBase = await probeAnchor({ get: () => null })
  assert.equal(noBase.mode, 'absent')
})

test('probeCapabilities 合并两个探针', async () => {
  const result = await probeCapabilities({ get: () => null })
  assert.equal(result.sqlite.ok, true)
  assert.equal(result.anchor.mode, 'absent')
  assert.ok(typeof result.at === 'number')
})
