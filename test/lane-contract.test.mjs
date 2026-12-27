import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveView } from '../lib/src/live.js'
import { openTestDb } from './lib/harness.mjs'

/*
 * The row contract both features share. Pinned before either feature could be
 * "done": the running and the stalled list must render the same object, and the
 * two new fields must be exactly `planTitle: string` and `ask: null | {…}`.
 */
test('行契约：两条道键集一致，planTitle 是 string，ask 是 null 或固定形状', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      { sessionId: 'run-1', percent: 50, done: 1, total: 2, staleMin: 0, state: 'running', objective: '运行目标' },
      { sessionId: 'old-1', percent: 20, done: 1, total: 5, staleMin: 90, state: 'stale', objective: '搁置目标' },
    ])
    live.setAsks([{ sessionId: 'run-1', kind: 'open', count: 2, question: 'q', header: 'h', callId: 'c' }], { mode: 'service', source: 'projections' })

    const lane = live.executionLane()
    assert.equal(lane.sessions.length, 1)
    assert.equal(lane.stalled.length, 0, '非运行且未完成的会话不再留在执行区停滞条')
    assert.equal(lane.parked.length, 1, '非运行且未完成归搁置区')
    assert.deepEqual(Object.keys(lane.sessions[0]).sort(), Object.keys(lane.parked[0]).sort(), '两条道共用同一行形状')
    assert.equal(typeof lane.sessions[0].planTitle, 'string')
    assert.equal(lane.parked[0].planTitle, '')
    assert.equal(lane.parked[0].ask, null, '没有等待就是 null，不是 undefined')
    assert.deepEqual(Object.keys(lane.sessions[0].ask).sort(), ['callId', 'count', 'header', 'kind', 'question'])
    assert.equal(lane.sessions[0].ask.kind, 'open')
    assert.equal(lane.sessions[0].ask.count, 2)
  } finally {
    env.cleanup()
  }
})
