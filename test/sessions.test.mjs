import test from 'node:test'
import assert from 'node:assert/strict'
import { RUNNING_STALE_MIN, boundSessionIds, runningSessions } from '../lib/src/sessions.js'

test('boundSessionIds：把所有卡上的绑定会话收成集合（重复与空值不算）', () => {
  const ids = boundSessionIds([
    { bindings: [{ sessionId: 's1' }, { sessionId: 's1' }] },
    { bindings: [{ sessionId: '' }, {}] },
    { bindings: [] },
    {},
    null,
  ])
  assert.deepEqual([...ids], ['s1'])
})

test('runningSessions：只留运行中且仍有活干的未绑定会话，按完成度降序、陈旧度升序', () => {
  const summary = {
    mode: 'service',
    sessions: [
      { sessionId: 'busy-old', percent: 40, done: 4, total: 10, staleMin: 2 },
      { sessionId: 'busy-new', percent: 90, done: 9, total: 10, staleMin: 1 },
      { sessionId: 'bound', percent: 99, done: 9, total: 10, staleMin: 0 },
      { sessionId: 'stalled', percent: 80, done: 8, total: 10, staleMin: RUNNING_STALE_MIN },
      { sessionId: 'dead', percent: 80, done: 8, total: 10, staleMin: 900 },
      /* 空锚点：既没有未完成任务，也没绑卡 —— 这就是把头部条撑成 8 条的那批。 */
      { sessionId: 'empty-anchor', percent: 0, done: 0, total: 0, staleMin: 0 },
      /* 计划全勾完的会话也不该占一条。 */
      { sessionId: 'finished', percent: 100, done: 10, total: 10, staleMin: 0 },
    ],
  }
  const cards = [{ bindings: [{ sessionId: 'bound' }] }]
  const list = runningSessions(summary, cards)
  assert.deepEqual(list.map(item => item.sessionId), ['busy-new', 'busy-old'])
  assert.equal(list[0].percent, 90)
  assert.equal(list[0].bound, false)
})

test('runningSessions：空输入、limit 与越界百分比都收敛', () => {
  assert.deepEqual(runningSessions(null, []), [])
  assert.deepEqual(runningSessions({ sessions: [] }, []), [])

  const summary = { sessions: Array.from({ length: 12 }, (_, i) => ({ sessionId: 's' + i, percent: 200 - i, done: i, total: 100, staleMin: 0 })) }
  const capped = runningSessions(summary, [], 3)
  assert.equal(capped.length, 3)
  assert.equal(capped[0].percent, 100, '百分比夹到 0..100')
  assert.equal(runningSessions(summary, [], 0).length, 8, 'limit<=0 落到默认上限 8')
})

test('runningSessions：没有任何未完成任务的会话一条都不进（空锚点不是「在跑」）', () => {
  const summary = {
    sessions: [
      { sessionId: 'a', percent: 0, done: 0, total: 0, staleMin: 0 },
      { sessionId: 'b', percent: 0, staleMin: 0 },
      { sessionId: 'c', percent: 100, done: 3, total: 3, staleMin: 0 },
      { sessionId: 'd', percent: 12, done: 1, total: 9, staleMin: 0 },
    ],
  }
  assert.deepEqual(runningSessions(summary, []).map(item => item.sessionId), ['d'])
})
