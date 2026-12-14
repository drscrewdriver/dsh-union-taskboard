import test from 'node:test'
import assert from 'node:assert/strict'
import { CENSUS_INTERVAL_MS, censusRow, createSessionCensus, pickStep } from '../lib/src/census.js'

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
  assert.deepEqual(seen[0].map(row => [row.sessionId, row.percent, row.staleMin, row.state]), [
    ['s1', 48, 0, 'running'],
    ['s2', 0, 0, 'offline'],
  ])
})

test('census：setAnchorClient 换客户端后立刻读新面（晚加载的 progress-union 能被看见）', async () => {
  const seen = []
  const census = createSessionCensus({ onCensus: rows => seen.push(rows) })
  await census.refresh()
  assert.deepEqual(seen[0], [], '还没有客户端时是空的')

  census.setAnchorClient({ mode: 'service', list: async () => [{ sessionId: 'late', anchor: { board: { summary: { percent: 7 } } } }] })
  await census.refresh()
  assert.deepEqual(seen[1].map(row => [row.sessionId, row.percent]), [['late', 7]])
})

test('censusRow：一个锚点 → 一行执行区可用的读数（含状态/计划/待办/当前步）', () => {
  const row = censusRow('s1', {
    board: { enabled: true, summary: { percent: 61, done: 11, total: 18 }, inFlight: [{ title: 'task_7: 实现' }], segment: { objective: '完成计划' } },
    time: { staleMin: 1, etaMin: 4, todoDone: 3, todoTotal: 9 },
  })
  assert.equal(row.sessionId, 's1')
  assert.equal(row.percent, 61)
  assert.equal(row.done, 11)
  assert.equal(row.total, 18)
  assert.equal(row.todoDone, 3)
  assert.equal(row.todoTotal, 9)
  assert.equal(row.state, 'running')
  assert.equal(row.plan, true)
  assert.equal(row.objective, '完成计划')
  assert.equal(row.step, 'task_7: 实现')

  assert.equal(censusRow('s2', null).state, 'offline', '没有锚点即离线')
  assert.equal(censusRow('s3', { board: { enabled: false, summary: {} }, time: { staleMin: 40 } }).state, 'offline', '≥30 分钟优先判离线')
  assert.equal(censusRow('s4', { board: { summary: { done: 5, total: 5 } }, time: { staleMin: 9 } }).state, 'finished')
  assert.equal(censusRow('s5', { board: { summary: { percent: 10 } }, time: { staleMin: 12 } }).state, 'stale')
})

test('census：service 模式下订阅已知会话，锚点一跳就立刻重读（不等 10s 定时器）', async () => {
  const seen = []
  const listeners = new Map()
  const timers = fakeTimers()
  let percent = 10
  const census = createSessionCensus({
    anchorClient: {
      mode: 'service',
      subscribe: (fn, sessionId) => { listeners.set(sessionId, fn); return () => listeners.delete(sessionId) },
      list: async () => [{ sessionId: 's1', anchor: { board: { summary: { percent } }, time: { staleMin: 0 } } }],
    },
    onCensus: rows => seen.push(rows),
    setIntervalImpl: timers.setIntervalImpl,
    clearIntervalImpl: timers.clearIntervalImpl,
  })
  census.start()
  await census.refresh()
  assert.equal(census.subscribed, 1, '已知会话被订阅')
  assert.equal(seen[seen.length - 1][0].percent, 10)

  percent = 42
  listeners.get('s1')()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(seen[seen.length - 1][0].percent, 42, '锚点 tick 立刻反映，而不是等下一个 10s 周期')

  census.dispose()
  assert.equal(census.subscribed, 0, 'dispose 退订干净')
})

test('pickStep：doing 优先于 todo，blocked 只在空时才顶上（旧实现拿 inFlight[0] 会把阻塞任务当当前步）', () => {
  const blocked = { title: 'task_24', status: 'blocked' }
  const todo = { title: 'task_3', status: 'todo' }
  const doing = { title: 'task_7', status: 'doing' }
  assert.equal(pickStep([blocked, todo, doing]).title, 'task_7', 'doing 必须赢')
  assert.equal(pickStep([blocked, todo]).title, 'task_3', '没有 doing 时退到 todo')
  assert.equal(pickStep([blocked]).title, 'task_24', '只剩阻塞项才显示它')
  assert.equal(pickStep([]), null)
  assert.equal(pickStep(null), null)
  /* 同一档位保持原顺序，避免读数在两次 tick 之间抖动。 */
  assert.equal(pickStep([{ title: 'a', status: 'doing' }, { title: 'b', status: 'doing' }]).title, 'a')
})

test('censusRow：当前步是正在做的那条，不是排在前面的阻塞项', () => {
  const anchor = {
    board: {
      enabled: true,
      summary: { percent: 87, done: 41, total: 50 },
      inFlight: [{ title: 'task_24: 版本串', status: 'blocked' }, { title: 'task_42: 修真问题', status: 'doing' }],
    },
    time: { staleMin: 0, todoDone: 41, todoTotal: 50, etaMin: 0 },
  }
  assert.equal(censusRow('s1', anchor).step, 'task_42: 修真问题')
})
