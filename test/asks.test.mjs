import test from 'node:test'
import assert from 'node:assert/strict'
import { ASK_TTL_MS, askRow, collectAsks, readAsks } from '../lib/src/asks.js'

const entry = (state, question, header) => ({ callId: 'call-' + state + '-' + question, state, questions: [{ question, header }] })
const projection = (...active) => ({ userQuestions: { questions: { active, settled: [] } } })

test('askRow：open 优先，continued 次之，settled 与空 active 一律 null', () => {
  assert.equal(askRow(null), null)
  assert.equal(askRow({}), null)
  assert.equal(askRow(projection()), null, '没有 active 就是没人等')
  assert.equal(askRow(projection({ callId: 'c', state: 'settled', questions: [{ question: '已答' }] })), null, 'settled 不提醒')

  const both = askRow(projection(entry('continued', '旧的'), entry('open', '新的')))
  assert.equal(both.kind, 'open', 'open 压过 continued')
  assert.equal(both.question, '新的')

  const waited = askRow(projection(entry('continued', '超时题')))
  assert.equal(waited.kind, 'continued')
  assert.equal(waited.count, 1)
})

test('askRow：题数按 chosen 组累加，题目缺失时回退 header 再回退 callId', () => {
  const multi = askRow({
    userQuestions: {
      questions: {
        active: [
          { callId: 'c1', state: 'open', questions: [{ question: 'a' }, { question: 'b' }] },
          { callId: 'c2', state: 'open', questions: [{ question: 'c' }] },
        ],
      },
    },
  })
  assert.equal(multi.count, 3, '两个等待项共 3 个问题')
  assert.equal(multi.question, 'a')

  const headerOnly = askRow(projection({ callId: 'c9', state: 'open', questions: [{ header: '标题即题目' }] }))
  assert.equal(headerOnly.question, '标题即题目')
  assert.equal(headerOnly.header, '标题即题目')

  const bare = askRow(projection({ callId: 'call-x', state: 'open' }))
  assert.equal(bare.question, 'call-x', '题面完全缺失时用 callId 兜底，不显示空白')
})

test('collectAsks：只读候选会话，单会话抛错只丢自己，TTL 内不重复读', () => {
  const values = {
    s1: projection(entry('open', '问题一')),
    s2: projection(),
    s3: projection(entry('continued', '超时')),
  }
  const reads = []
  const snapshots = []
  const agents = {
    get(id) {
      reads.push(id)
      if (id === 'boom') throw new Error('boom')
      return values[id] === undefined ? null : { session: { id } }
    },
  }
  const projections = {
    snapshot(session, keys) {
      snapshots.push([session.id, keys.join(',')])
      return { values: values[session.id], asOfSeq: 1 }
    },
  }
  const candidates = ['s1', 's2', 's3', 'boom', 'missing', 's1', '']
  const rows = collectAsks({ agents, projections, sessionIds: candidates, now: 1000 })
  assert.deepEqual(rows.map(row => row.sessionId).sort(), ['s1', 's3'], '只有真的在等的那几条进结果')
  assert.equal(rows.find(row => row.sessionId === 's1').kind, 'open')
  assert.equal(reads.includes('not-a-candidate'), false, '候选集之外一条都不读')
  assert.equal(snapshots.every(([, keys]) => keys === 'userQuestions'), true, '只请求 userQuestions 投影')
  assert.equal(rows[0].at, 1000, '行上带读取时刻')

  const cache = new Map()
  collectAsks({ agents, projections, sessionIds: ['s1'], now: 5000, cache })
  const before = snapshots.length
  collectAsks({ agents, projections, sessionIds: ['s1'], now: 5000 + ASK_TTL_MS - 1, cache })
  assert.equal(snapshots.length, before, 'TTL 内不再折叠同一会话')
  collectAsks({ agents, projections, sessionIds: ['s1'], now: 5000 + ASK_TTL_MS, cache })
  assert.equal(snapshots.length, before + 1, 'TTL 到期后重读一次')
  collectAsks({ agents, projections, sessionIds: ['s2'], now: 9000, cache })
  assert.equal(cache.has('s1'), false, '不再展示的会话要从缓存里清掉')
})

test('readAsks：缺服务 = absent（不是 error），有服务 = service/projections，且永不 throw', () => {
  const bare = readAsks({ get: () => undefined }, 1, ['s1'])
  assert.deepEqual(bare, { ok: false, mode: 'absent', source: 'absent', rows: [] })

  const throwingCtx = {
    get: () => {
      throw new Error('proxy exploded')
    },
  }
  assert.equal(readAsks(throwingCtx, 1, ['s1']).mode, 'absent', '软读失败要降级成 absent，不能炸')

  const values = { s1: projection(entry('open', '问题')) }
  const ctx = {
    get: name => (name === 'agents'
      ? { get: id => (values[id] === undefined ? null : { session: { id } }) }
      : name === 'sessionProjections'
        ? { snapshot: session => ({ values: values[session.id] }) }
        : undefined),
  }
  const good = readAsks(ctx, 10, ['s1'])
  assert.equal(good.ok, true)
  assert.equal(good.mode, 'service')
  assert.equal(good.source, 'projections', '数据源如实上报')
  assert.equal(good.rows[0].question, '问题')

  const brokenProjections = { get: name => (name === 'agents' ? { get: () => ({ session: { id: 's1' } }) } : { snapshot: () => { throw new Error('boom') } }) }
  const degraded = readAsks(brokenProjections, 10, ['s1'])
  assert.equal(degraded.ok, true, '单会话失败不是整体失败')
  assert.deepEqual(degraded.rows, [])
})
