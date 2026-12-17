import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSessionTitle } from '../lib/src/session-title.js'

test('标题优先来自 live snapshot，拿到后不再走缓存或 sessionTitle', () => {
  const session = { id: 's1' }
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get(id) { calls.push(['get', id]); return session } }
      if (name === 'sessionProjections') return {
        snapshot(input, keys) { calls.push(['snapshot', input, keys]); return { values: { title: '  Live title  ' } } },
        getProjectionsFromCache() { throw new Error('cache must not be read after a live title') },
      }
      if (name === 'sessionTitle') return { get() { throw new Error('fallback must not run after a live title') } }
      return null
    },
  }
  assert.equal(resolveSessionTitle(ctx, 's1'), 'Live title')
  assert.deepEqual(calls, [['get', 's1'], ['snapshot', session, ['title']]])
})

test('live 缺失时读取冷缓存，参数使用 header 与 acceptLowerFormatVersion', () => {
  const session = { id: 'cold-1' }
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get: () => session }
      if (name === 'sessionProjections') return {
        snapshot: () => ({ values: { title: '   ' } }),
        getProjectionsFromCache(header, keys, options) {
          calls.push([header, keys, options])
          return { values: { title: '  Cold title  ' } }
        },
      }
      if (name === 'sessionTitle') return { get() { throw new Error('fallback must not run after a cached title') } }
      return null
    },
  }
  assert.equal(resolveSessionTitle(ctx, 'cold-1'), 'Cold title')
  assert.deepEqual(calls, [[{ id: 'cold-1' }, ['title'], { acceptLowerFormatVersion: true }]])
})

test('sessionTitle 兼容 string 与 { title }，并接收 live session 对象', () => {
  const session = { id: 's-service' }
  let seen
  let raw = '  Service title  '
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get: () => session }
      if (name === 'sessionTitle') return { get(input) { seen = input; return raw } }
      return null
    },
  }
  assert.equal(resolveSessionTitle(ctx, 's-service'), 'Service title')
  assert.equal(seen, session)
  raw = { title: '  Object title  ' }
  assert.equal(resolveSessionTitle(ctx, 's-service'), 'Object title')
})

test('服务全缺席或标题为空时返回空串，不抛错', () => {
  assert.equal(resolveSessionTitle(null, 's1'), '')
  assert.equal(resolveSessionTitle(undefined, 's1'), '')
  assert.equal(resolveSessionTitle({ get: () => null }, 's1'), '')
  assert.equal(resolveSessionTitle({ get: () => null }, ''), '')
  const empty = {
    get(name) {
      if (name === 'sessions') return { get: () => ({ id: 's1' }) }
      if (name === 'sessionProjections') return {
        snapshot: () => ({ values: { title: ' ' } }),
        getProjectionsFromCache: () => ({ values: {} }),
      }
      if (name === 'sessionTitle') return { get: () => ({ title: '' }) }
      return null
    },
  }
  assert.equal(resolveSessionTitle(empty, 's1'), '')
})

test('任一来源抛错只降级到下一步，全部抛错返回空串', () => {
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get: () => ({ id: 's1' }) }
      if (name === 'sessionProjections') return {
        snapshot() { throw new Error('snapshot exploded') },
        getProjectionsFromCache() { return { values: { title: 'Cached after throw' } } },
      }
      return null
    },
  }
  assert.equal(resolveSessionTitle(ctx, 's1'), 'Cached after throw')
  const allThrow = { get() { throw new Error('service getter exploded') } }
  assert.equal(resolveSessionTitle(allThrow, 's1'), '')
})
