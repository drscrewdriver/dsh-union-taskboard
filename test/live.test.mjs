import test from 'node:test'
import assert from 'node:assert/strict'
import { addBinding, createTask, deleteTask, listTasks } from '../lib/src/ledger.js'
import { aggregateProgress, buildCard, createLiveView, createProgressPoller } from '../lib/src/live.js'
import { openTestDb } from './lib/harness.mjs'

const anchorOf = (percent, staleMin) => ({ board: { summary: { percent, done: 1, total: 2, inFlight: 1 } }, time: { staleMin, etaMin: 5 } })

test('卡级子进度：两会话取均值、stale 取最大、缺席有徽标', () => {
  const bindings = [{ sessionId: 'a' }, { sessionId: 'b' }]
  const anchors = new Map([['a', anchorOf(40, 3)], ['b', anchorOf(60, 7)]])
  const merged = aggregateProgress({ id: 't1' }, bindings, anchors)
  assert.equal(merged.sessionPercent, 50)
  assert.equal(merged.worstStaleMin, 7)
  assert.equal(merged.absent, false)
  assert.deepEqual(merged.sessions.map(session => session.absent), [false, false])

  const missing = aggregateProgress({ id: 't1' }, [{ sessionId: 'a' }], new Map())
  assert.equal(missing.absent, true)
  assert.equal(missing.sessionPercent, 0)
  assert.equal(missing.worstStaleMin, null)
  assert.equal(missing.sessions[0].absent, true)

  const none = aggregateProgress({ id: 't1' }, [], anchors)
  assert.equal(none.sessionPercent, null)
  assert.equal(none.absent, false)
  assert.deepEqual(none.sessions, [])
})

test('card 视图把计划进度与子进度拼在一起，且不落库', async () => {
  const env = await openTestDb()
  try {
    const created = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 's1', sessionTitle: '会话一', boundBy: 'user' })
    const before = JSON.stringify(listTasks(env.db, { limit: 10 }))
    const card = buildCard(env.db, created.task, [{ sessionId: 's1', sessionTitle: '会话一' }], new Map([['s1', anchorOf(25, 2)]]))
    assert.equal(card.sessionPercent, 25)
    assert.equal(card.worstStaleMin, 2)
    assert.equal(card.anchorAbsent, false)
    assert.equal(card.sessions.length, 1)
    assert.equal(JSON.stringify(listTasks(env.db, { limit: 10 })), before, '子进度不得回写账本')
  } finally {
    env.cleanup()
  }
})

test('内存视图：viewRev 严格递增，锚点注入只在内存', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    const first = live.viewRev
    assert.ok(live.bump() > first)
    assert.equal(live.anchorCount, 0)
    createTask(env.db, { title: '卡', actor: 'user' })
    const snapshot = live.snapshot()
    assert.equal(snapshot.tasks.length, 1)
    assert.equal(snapshot.counts.requirements, 1)
    live.setAnchors({ s1: anchorOf(10, 1) })
    assert.equal(live.anchorCount, 1)
    assert.equal(live.sessionSummary('service').sessions[0].sessionId, 's1')
    const state = live.state({ cursor: 0, includeEvents: false })
    assert.equal(state.ok, true)
    assert.equal(state.events.length, 0)
  } finally {
    env.cleanup()
  }
})

function fakeTimers() {
  const scheduled = []
  const state = { cleared: 0 }
  return {
    scheduled,
    state,
    setIntervalImpl(fn, ms) {
      const handle = { fn, ms, id: scheduled.length + 1 }
      scheduled.push(handle)
      return handle
    },
    clearIntervalImpl() {
      state.cleared += 1
    },
  }
}

test('执行区为空 → 0 轮询（不装定时器）；有绑定 → 1s list() 兜底；清空即停', async () => {
  const env = await openTestDb()
  try {
    const timers = fakeTimers()
    const calls = []
    const anchorClient = {
      mode: 'service',
      list: async () => {
        calls.push('list')
        return [{ sessionId: 's1', anchor: anchorOf(30, 1) }]
      },
      get: async () => anchorOf(30, 1),
      subscribe: () => () => {},
    }
    const received = []
    const poller = createProgressPoller({
      db: env.db,
      anchorClient,
      onAnchors: anchors => received.push(anchors),
      setIntervalImpl: timers.setIntervalImpl,
      clearIntervalImpl: timers.clearIntervalImpl,
    })

    assert.equal(poller.start(), null)
    assert.equal(poller.active, false)
    assert.equal(timers.scheduled.length, 0, '执行区为空不得装定时器')
    const empty = await poller.refresh()
    assert.equal(empty.targets, 0)
    assert.equal(calls.length, 0, '目标为空不得调用 list()')

    const created = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 's1', boundBy: 'user' })
    poller.start()
    assert.equal(poller.active, true)
    assert.equal(timers.scheduled.length, 1)
    assert.equal(timers.scheduled[0].ms, 1000, '兜底节奏必须是 1s')

    const tick = await poller.refresh()
    assert.equal(tick.targets, 1)
    assert.equal(tick.anchors, 1)
    assert.equal(calls.length, 1)
    assert.equal(received.at(-1).get('s1').board.summary.percent, 30)
    assert.equal(poller.timers.subscribed, 1, 'service 模式必须逐会话订阅')

    const before = JSON.stringify(listTasks(env.db, { limit: 10 }))
    assert.equal(JSON.stringify(listTasks(env.db, { limit: 10 })), before, '轮询不得写账本')

    deleteTask(env.db, { id: created.task.id })
    const gone = await poller.refresh()
    assert.equal(gone.targets, 0)
    assert.equal(poller.active, false)
    assert.equal(timers.state.cleared, 1, '卡离开执行区必须清定时器')
    poller.dispose()
  } finally {
    env.cleanup()
  }
})

test('anchor 缺席降级：不报错、不轮询锚点、视图显示缺席', async () => {
  const env = await openTestDb()
  try {
    const timers = fakeTimers()
    const created = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: created.task.id, sessionId: 's1', boundBy: 'user' })
    const received = []
    const poller = createProgressPoller({
      db: env.db,
      anchorClient: { mode: 'absent' },
      onAnchors: anchors => received.push(anchors),
      setIntervalImpl: timers.setIntervalImpl,
      clearIntervalImpl: timers.clearIntervalImpl,
    })
    const result = await poller.refresh()
    assert.equal(result.degraded, true)
    assert.equal(result.anchors, 0)
    assert.equal(received.at(-1).size, 0)
    poller.dispose()
  } finally {
    env.cleanup()
  }
})

test('普查面：运行中但未绑定到卡的会话也能进 sessionSummary.running', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      /* 有未完成任务，才算「在跑」；空锚点不再进 running。 */
      { sessionId: 'running-unbound', percent: 48, done: 5, total: 11, staleMin: 0 },
      { sessionId: 'stale-one', percent: 90, done: 9, total: 10, staleMin: 900 },
      { sessionId: 'empty-anchor', percent: 0, done: 0, total: 0, staleMin: 0 },
    ])
    const bound = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    assert.equal(bound.ok, true)
    const linked = addBinding(env.db, { taskId: bound.task.id, sessionId: 'bound-session', actor: 'user' })
    assert.equal(linked.ok, true)
    live.setAnchors({ 'bound-session': anchorOf(70, 1) })

    const summary = live.sessionSummary('service')
    assert.deepEqual(summary.sessions.map(row => row.sessionId).sort(), ['bound-session', 'empty-anchor', 'running-unbound', 'stale-one'])
    assert.deepEqual(summary.running.map(row => row.sessionId), ['running-unbound'], '未绑定、运行中且有活干的才进 running')
    assert.equal(summary.total, 4)
  } finally {
    env.cleanup()
  }
})

test('执行区实时道：带计划的运行中会话即使没绑定卡也进道，绑定的带上卡 id', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      { sessionId: 'plan-unbound', percent: 61, done: 11, total: 18, todoDone: 3, todoTotal: 9, staleMin: 1, etaMin: 4, state: 'running', plan: true, objective: '完成计划', step: 'task_7: 实现' },
      { sessionId: 'bound-session', percent: 20, done: 2, total: 10, staleMin: 2, state: 'running', plan: true },
      { sessionId: 'idle-no-plan', percent: 0, staleMin: 0, state: 'running', plan: false },
      { sessionId: 'gone', percent: 90, staleMin: 40, state: 'offline', plan: true },
    ])
    const card = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    assert.equal(card.ok, true)
    addBinding(env.db, { taskId: card.task.id, sessionId: 'bound-session', actor: 'user' })

    const lane = live.executionLane()
    const ids = lane.sessions.map(row => row.sessionId).sort()
    assert.deepEqual(ids, ['bound-session', 'plan-unbound'], '无计划且未绑定的不进道，离线的不进道')
    const unboundRow = lane.sessions.find(row => row.sessionId === 'plan-unbound')
    assert.equal(unboundRow.bound, false)
    assert.equal(unboundRow.cardId, null)
    assert.equal(unboundRow.percent, 61)
    assert.equal(unboundRow.todoDone, 3)
    assert.equal(unboundRow.step, 'task_7: 实现')
    const boundRow = lane.sessions.find(row => row.sessionId === 'bound-session')
    assert.equal(boundRow.bound, true)
    assert.equal(boundRow.cardId, card.task.id, '绑定了就有卡 id 可跳转')
    assert.equal(boundRow.stage, 'execution')
  } finally {
    env.cleanup()
  }
})

test('执行区分流：未完成的 running→sessions、其余→parked.stalled；已完成（done 卡或进度满）从所有实时道移除', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      { sessionId: 'running-bound', percent: 40, done: 4, total: 10, staleMin: 1, state: 'running', plan: true, planSlug: 'lane-plan', objective: '目标' },
      /* 非运行且未完成：无论 stale 还是 finished，都归搁置区的停滞条。 */
      { sessionId: 'parked-plan', percent: 70, done: 7, total: 10, staleMin: 12, state: 'stale', plan: true, planSlug: 'old-plan', objective: '目标' },
      { sessionId: 'finished-incomplete', percent: 60, done: 5, total: 8, staleMin: 7, state: 'finished', plan: true, planSlug: 'mid-plan', objective: '目标' },
      /* 以下都算已完成：绑 done 卡、进度达到 total、或 done 卡会话还暂报 running。 */
      { sessionId: 'finished-all', percent: 100, done: 9, total: 9, staleMin: 6, state: 'finished', plan: true, objective: '目标' },
      { sessionId: 'stale-complete', percent: 100, done: 6, total: 6, staleMin: 12, state: 'stale', plan: true, planSlug: 'done-plan', objective: '目标' },
      { sessionId: 'running-done-card', percent: 30, done: 3, total: 10, staleMin: 0, state: 'running', plan: true, objective: '目标' },
      { sessionId: 'offline-one', percent: 10, done: 1, total: 10, staleMin: 90, state: 'offline', plan: true, objective: '目标' },
      { sessionId: 'offline-complete', percent: 100, done: 10, total: 10, staleMin: 90, state: 'offline', plan: true, objective: '目标' },
      /* 活跃卡尚未标 done，但进度已报满：不能再以“已完成”徽标落进搁置区。 */
      { sessionId: 'finished-open-card', percent: 100, done: 10, total: 10, staleMin: 6, state: 'finished', plan: true, objective: '目标' },
      /* 未绑卡且计划已完成：没有 live 行可显示，也不能借停滞条重复出现。 */
      { sessionId: 'finished-unbound-plan', percent: 100, done: 5, total: 5, staleMin: 8, state: 'finished', plan: true, objective: '目标' },
    ])
    const execCard = createTask(env.db, { title: '执行中卡', stage: 'execution', actor: 'user' })
    assert.equal(execCard.ok, true, JSON.stringify(execCard.error))
    const doneCard = createTask(env.db, { title: '已完成卡', stage: 'done', actor: 'user' })
    assert.equal(doneCard.ok, true, JSON.stringify(doneCard.error))
    addBinding(env.db, { taskId: execCard.task.id, sessionId: 'running-bound', actor: 'user' })
    addBinding(env.db, { taskId: execCard.task.id, sessionId: 'finished-incomplete', actor: 'user' })
    addBinding(env.db, { taskId: execCard.task.id, sessionId: 'finished-open-card', actor: 'user' })
    addBinding(env.db, { taskId: doneCard.task.id, sessionId: 'finished-all', actor: 'user' })
    addBinding(env.db, { taskId: doneCard.task.id, sessionId: 'stale-complete', actor: 'user' })
    addBinding(env.db, { taskId: doneCard.task.id, sessionId: 'running-done-card', actor: 'user' })
    addBinding(env.db, { taskId: doneCard.task.id, sessionId: 'offline-complete', actor: 'user' })

    const lane = live.executionLane()
    assert.deepEqual(lane.sessions.map(row => row.sessionId), ['running-bound'], '只有运行中且未完成的行进执行道')
    assert.deepEqual(lane.stalled, [], '已完成会话不再出现在停滞条')
    assert.deepEqual(lane.parked.map(row => row.sessionId).sort(), ['finished-incomplete', 'offline-one', 'parked-plan'], '只有未完成的非运行行归搁置区（含离线）')
    assert.equal(lane.sessions.some(row => row.state !== 'running'), false, 'sessions 里不得混入非运行行')
    assert.equal(lane.parked.find(row => row.sessionId === 'offline-one').state, 'offline', '搁置区保留离线状态徽标')
    const completed = ['finished-all', 'stale-complete', 'offline-complete', 'running-done-card', 'finished-open-card', 'finished-unbound-plan']
    for (const list of [lane.sessions, lane.stalled, lane.parked]) {
      for (const id of completed) assert.equal(list.some(row => row.sessionId === id), false, id + ' 已完成，三处都不能有')
    }

    /* 两条实时道共用同一行形状，含 planSlug。 */
    assert.deepEqual(Object.keys(lane.sessions[0]).sort(), Object.keys(lane.parked[0]).sort(), 'sessions/parked 共用行形状')
    assert.equal(lane.sessions.find(row => row.sessionId === 'running-bound').planSlug, 'lane-plan')
    assert.equal(lane.parked.find(row => row.sessionId === 'parked-plan').planSlug, 'old-plan')
    assert.equal(lane.parked.find(row => row.sessionId === 'finished-incomplete').bound, true, '绑定未完成卡时仍可带卡信息')

    const state = live.state({ includeEvents: false })
    assert.equal(Array.isArray(state.execution.stalled), true, '/state.execution.stalled 兼容字段必须存在')
    assert.deepEqual(state.execution.stalled, [], '/state 同样不得把已完成会话塞回停滞条')
    assert.deepEqual(state.execution.sessions.map(row => row.sessionId), ['running-bound'])
    assert.equal(Array.isArray(state.parked.stalled), true, '/state.parked.stalled 必须存在')
    assert.deepEqual(state.parked.stalled.map(row => row.sessionId).sort(), ['finished-incomplete', 'offline-one', 'parked-plan'])
  } finally {
    env.cleanup()
  }
})

test('/state 带 execution.sessions，执行区道随 /state 一并下发', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([{ sessionId: 'live-one', percent: 33, done: 3, total: 9, staleMin: 0, state: 'running', plan: true }])
    const state = live.state({ includeEvents: false, capability: null })
    assert.equal(Array.isArray(state.execution.sessions), true)
    assert.deepEqual(state.execution.sessions.map(row => row.sessionId), ['live-one'])
    assert.equal(state.execution.sessions[0].percent, 33)
  } finally {
    env.cleanup()
  }
})

test('搁置区：未绑卡但计划 slug 的卡已在完成区 → 不进停滞条；同 slug 另有活跃卡则保留', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      /* 会话从未绑定到卡，自身进度也没跑满；但项目卡已经在完成区。 */
      { sessionId: 'closed-plan', percent: 30, done: 2, total: 7, staleMin: 12, state: 'stale', plan: true, planSlug: 'closed-plan', objective: '完成项目的旧会话' },
      /* 同一计划目录已开新一轮：旧完成卡不能把活跃会话藏掉。 */
      { sessionId: 'rerun-plan', percent: 20, done: 1, total: 5, staleMin: 9, state: 'offline', plan: true, planSlug: 'rerun-plan', objective: '新一轮目标' },
    ])
    const closedCard = createTask(env.db, { title: '已完成项目', stage: 'done', planSlug: 'closed-plan', actor: 'user' })
    assert.equal(closedCard.ok, true, JSON.stringify(closedCard.error))
    const oldRound = createTask(env.db, { title: '旧一轮已完成', stage: 'done', planSlug: 'rerun-plan', actor: 'user' })
    assert.equal(oldRound.ok, true, JSON.stringify(oldRound.error))
    const newRound = createTask(env.db, { title: '新一轮计划', stage: 'plan', planSlug: 'rerun-plan', actor: 'user' })
    assert.equal(newRound.ok, true, JSON.stringify(newRound.error))

    const lane = live.executionLane()
    for (const list of [lane.sessions, lane.stalled, lane.parked]) {
      assert.equal(list.some(row => row.sessionId === 'closed-plan'), false, '完成区项目对应的会话不得出现在任何实时道')
    }
    assert.deepEqual(lane.parked.map(row => row.sessionId), ['rerun-plan'], '同 slug 的活跃卡仍然保留其搁置行')
    assert.equal(lane.parked[0].planTitle, '旧一轮已完成', 'slug 标题反查保持既有行为')

    const state = live.state({ includeEvents: false, capability: null })
    assert.deepEqual(state.parked.stalled.map(row => row.sessionId), ['rerun-plan'], '/state 的停滞条同样排除完成项目')
    assert.deepEqual(state.execution.sessions, [])
  } finally {
    env.cleanup()
  }
})

test('搁置区归位：关联会话在跑的搁置卡只出现在执行区，停止后回搁置区', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    const parked = createTask(env.db, { title: '搁置卡', stage: 'parked', actor: 'user' })
    assert.equal(parked.ok, true, JSON.stringify(parked.error))
    addBinding(env.db, { taskId: parked.task.id, sessionId: 'sess-parked', actor: 'user' })

    /* 会话在跑（有未完成任务）→ 卡归位到执行区，且搁置区里不再有它。 */
    live.setCensus([{ sessionId: 'sess-parked', percent: 30, done: 3, total: 10, staleMin: 0, objective: '目标' }])
    const running = live.state({ includeEvents: false })
    const ids = stage => (running.stages.byStage[stage] || []).map(card => card.id)
    assert.ok(ids('execution').includes(parked.task.id), '在跑的搁置卡要在执行区')
    assert.ok(!ids('parked').includes(parked.task.id), '同一张卡不得同时出现在搁置区')
    assert.deepEqual(running.stages.relocated, [parked.task.id])

    /* 会话停了（陈旧）→ 回到搁置区。 */
    live.setCensus([{ sessionId: 'sess-parked', percent: 30, done: 3, total: 10, staleMin: 120, objective: '目标' }])
    const stopped = live.state({ includeEvents: false })
    const stoppedIds = stage => (stopped.stages.byStage[stage] || []).map(card => card.id)
    assert.ok(stoppedIds('parked').includes(parked.task.id), '会话停了要回搁置区')
    assert.ok(!stoppedIds('execution').includes(parked.task.id))
    assert.deepEqual(stopped.stages.relocated, [])
  } finally {
    env.cleanup()
  }
})

test('搁置区停滞条只列有目标的项目：无目标/空白的非运行行不出现，运行中的无目标会话仍保留', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    live.setCensus([
      { sessionId: 'tracked', percent: 40, done: 2, total: 5, staleMin: 20, state: 'stale', plan: true, objective: '在追的目标' },
      { sessionId: 'untracked-empty', percent: 30, done: 1, total: 4, staleMin: 80, state: 'offline', plan: true, objective: '' },
      { sessionId: 'untracked-space', percent: 30, done: 1, total: 4, staleMin: 15, state: 'stale', plan: true, objective: '   ' },
      { sessionId: 'untracked-missing', percent: 50, done: 1, total: 2, staleMin: 10, state: 'stale', plan: true },
      { sessionId: 'untracked-running', percent: 50, done: 1, total: 2, staleMin: 0, state: 'running', plan: true, objective: '' },
    ])
    const card = createTask(env.db, { title: '执行卡', stage: 'execution', actor: 'user' })
    assert.equal(card.ok, true, JSON.stringify(card.error))
    addBinding(env.db, { taskId: card.task.id, sessionId: 'untracked-missing', actor: 'user' })

    const lane = live.executionLane()
    assert.deepEqual(lane.sessions.map(row => row.sessionId), ['untracked-running'], '运行中的无目标会话仍必须可见')
    assert.deepEqual(lane.parked.map(row => row.sessionId), ['tracked'], '停滞条只保留有目标的非运行项目')
    const state = live.state({ includeEvents: false, capability: null })
    assert.deepEqual(state.parked.stalled.map(row => row.sessionId), ['tracked'], '/state 的停滞条同样排除无目标行')
    assert.deepEqual(state.execution.sessions.map(row => row.sessionId), ['untracked-running'])
  } finally {
    env.cleanup()
  }
})

test('执行道标题：绑定卡标题优先，slug 反查兜底，都没有给空串', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    const bound = createTask(env.db, { title: '中文计划标题', stage: 'execution', planSlug: 'en-slug', actor: 'user' })
    assert.equal(bound.ok, true, JSON.stringify(bound.error))
    addBinding(env.db, { taskId: bound.task.id, sessionId: 'sess-bound', actor: 'user' })
    const slugOnly = createTask(env.db, { title: '按 slug 命中的标题', stage: 'plan', planSlug: 'slug-only', actor: 'user' })
    assert.equal(slugOnly.ok, true, JSON.stringify(slugOnly.error))

    live.setCensus([
      { sessionId: 'sess-bound', percent: 40, done: 4, total: 10, staleMin: 0, planSlug: 'en-slug' },
      { sessionId: 'sess-slug', percent: 20, done: 2, total: 10, staleMin: 0, planSlug: 'slug-only' },
      { sessionId: 'sess-noplan', percent: 10, done: 1, total: 10, staleMin: 0, planSlug: '' },
    ])
    const rowOf = (id) => live.executionLane().sessions.find(row => row.sessionId === id) || {}
    assert.equal(rowOf('sess-bound').planTitle, '中文计划标题', '绑定卡的中文标题直接上道行')
    assert.equal(rowOf('sess-slug').planTitle, '按 slug 命中的标题', '没绑定就按 slug 反查计划卡标题')
    assert.equal(rowOf('sess-noplan').planTitle, '', '两者都没有给空串，前端才好回退 slug')
    assert.equal(rowOf('sess-bound').planSlug, 'en-slug', 'slug 仍在，降级为悬浮提示的来源')
  } finally {
    env.cleanup()
  }
})

test('ask：道行带等待字段、等待行置顶、卡片同源、/state 汇总，清空即归零', async () => {
  const env = await openTestDb()
  try {
    const live = createLiveView({ db: env.db, configReader: { get: () => ({ maxCards: 50, streamThrottleMs: 800 }) } })
    const waiting = createTask(env.db, { title: '等待卡', stage: 'execution', actor: 'user' })
    assert.equal(waiting.ok, true, JSON.stringify(waiting.error))
    addBinding(env.db, { taskId: waiting.task.id, sessionId: 'sess-wait', actor: 'user' })
    const busy = createTask(env.db, { title: '在跑的卡', stage: 'execution', actor: 'user' })
    addBinding(env.db, { taskId: busy.task.id, sessionId: 'sess-fresh', actor: 'user' })

    live.setCensus([
      { sessionId: 'sess-wait', percent: 10, done: 1, total: 10, staleMin: 0 },
      { sessionId: 'sess-fresh', percent: 90, done: 9, total: 10, staleMin: 0 },
    ])
    live.setAsks([{ sessionId: 'sess-wait', kind: 'open', count: 2, question: '选哪个？', callId: 'c1' }], { mode: 'service', source: 'projections' })

    const lane = live.executionLane()
    assert.equal(lane.sessions[0].sessionId, 'sess-wait', '等待中的行必须置顶，即使它进度最低')
    assert.equal(lane.sessions[0].ask.kind, 'open')
    assert.equal(lane.sessions[0].ask.question, '选哪个？')
    assert.equal(lane.sessions.every(row => 'ask' in row), true, '两条道每行都带 ask 字段（无等待为 null）')

    const state = live.state({ includeEvents: false })
    assert.equal(state.asks.mode, 'service')
    assert.equal(state.asks.source, 'projections')
    assert.equal(state.asks.count, 1, '等待中的会话数')
    assert.equal(state.asks.questions, 2, '等待中的问题数')
    assert.deepEqual(state.asks.sessions.map(row => row.sessionId), ['sess-wait'])
    const cardOf = (id) => state.tasks.find(task => task.id === id)
    assert.equal(cardOf(waiting.task.id).ask.question, '选哪个？', '卡片与道行同源')
    assert.equal(cardOf(busy.task.id).ask, null, '没有等待会话的卡不得有徽标')

    live.setAsks([])
    const cleared = live.state({ includeEvents: false })
    assert.equal(cleared.asks.count, 0)
    assert.equal(cleared.tasks.every(task => task.ask === null), true, '清空要能真的清空')
    assert.equal(live.executionLane().sessions.every(row => row.ask === null), true)
  } finally {
    env.cleanup()
  }
})
