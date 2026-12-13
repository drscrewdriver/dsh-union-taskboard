import test from 'node:test'
import assert from 'node:assert/strict'
import { CENSUS_INTERVAL_MS, createSessionCensus } from '../src/census.js'

function fakeTimers() {
  const scheduled = []
  return {
    scheduled,
    setIntervalImpl(fn, ms) { scheduled.push({ fn, ms }); return { unref() {} } },
    clearIntervalImpl() { scheduled.length = 0 },
  }
}

test('census：默认 10s，start 只挂一个定时器，dispose 清掉', () => {
  const timers = fakeTimers()
  const census = createSessionCensus({ setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl })
  assert.equal(census.intervalMs, CENSUS_INTERVAL_MS)
  assert.equal(census.active, false)
  census.start()
  census.start()
  assert.equal(timers.scheduled.length, 1, '重复 start 不得挂第二个定时器')
  assert.equal(census.active, true)
  assert.equal(timers.scheduled[0].ms, CENSUS_INTERVAL_MS)
  census.dispose()
  assert.equal(census.active, false)
})

test('census：空/absent 客户端上报空普查，不抛错', async () => {
  const seen = []
  const census = createSessionCensus({ onCensus: rows => seen.push(rows) })
  assert.deepEqual(await census.refresh(), { polled: false, sessions: 0 })
  assert.deepEqual(seen, [[]])

  const broken = createSessionCensus({
    anchorClient: { mode: 'service', list: async () => { throw new Error('plane down') } },
    onCensus: rows => seen.push(rows),
  })
  assert.deepEqual(await broken.refresh(), { polled: true, sessions: 0 })
  assert.deepEqual(seen[seen.length - 1], [], '锚点面故障降级为空普查，不冒泡')
})

test('census：读出 sessionId/percent/staleMin，丢掉没有 id 的行', async () => {
  const seen = []
  const census = createSessionCensus({
    anchorClient: {
      mode: 'service',
      list: async () => [
        { sessionId: 's1', anchor: { board: { summary: { percent: 48 } }, time: { staleMin: 0 } } },
        { sessionId: '', anchor: {} },
        { anchor: {} },
        { sessionId: 's2', anchor: null },
      ],
    },
    onCensus: rows => seen.push(rows),
  })
  assert.deepEqual(await census.refresh(), { polled: true, sessions: 2 })
  assert.deepEqual(seen[0], [
    { sessionId: 's1', percent: 48, staleMin: 0 },
    { sessionId: 's2', percent: 0, staleMin: 0 },
  ])
})

test('census：setAnchorClient 换客户端后立刻读新面（晚加载的 progress-union 能被看见）', async () => {
  const seen = []
  const census = createSessionCensus({ onCensus: rows => seen.push(rows) })
  await census.refresh()
  assert.deepEqual(seen[0], [], '还没有客户端时是空的')

  census.setAnchorClient({ mode: 'service', list: async () => [{ sessionId: 'late', anchor: { board: { summary: { percent: 7 } } } }] })
  await census.refresh()
  assert.deepEqual(seen[1], [{ sessionId: 'late', percent: 7, staleMin: 0 }])
})
