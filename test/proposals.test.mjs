import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PROPOSAL_CODES, propose } from '../lib/src/proposals.js'

const baseTask = (overrides = {}) => ({
  id: 't1',
  code: 'UT-1',
  title: '卡',
  stage: 'plan',
  acceptance: '验收标准',
  plan: { ok: true, tasksTotal: 2, tasksDone: 1, checklistTotal: 1, checklistDone: 0 },
  sessions: [],
  ...overrides,
})

const codes = proposals => proposals.map(item => item.code)

test('五条建议规则：红→绿各一条（绿 = 条件满足才出现）', () => {
  assert.deepEqual(codes(propose({ tasks: [baseTask()] })), [], '健康的计划卡不得产生建议')

  const missingDod = propose({ tasks: [baseTask({ acceptance: '' })] })
  assert.deepEqual(codes(missingDod), ['MISSING_DOD'])
  assert.equal(missingDod[0].taskId, 't1')
  assert.ok(missingDod[0].suggest.length > 0)

  const complete = { ok: true, tasksTotal: 2, tasksDone: 2, checklistTotal: 1, checklistDone: 1 }
  const ready = propose({ tasks: [baseTask({ stage: 'execution', plan: complete })] })
  assert.deepEqual(codes(ready), ['READY_TO_ACCEPT'])
  assert.equal(ready[0].severity, 'info')

  const planStuck = propose({ tasks: [baseTask({ stage: 'execution', acceptance: '', plan: complete })] })
  assert.equal(codes(planStuck).includes('PLAN_COMPLETE_STUCK'), true)
  assert.equal(codes(planStuck).includes('READY_TO_ACCEPT'), false, '缺验收不得建议验收')
  assert.equal(codes(planStuck).includes('MISSING_DOD'), true)

  const stale = propose({ tasks: [baseTask({ stage: 'execution', sessions: [{ sessionId: 's1', state: 'stale', staleMin: 7 }] })] })
  assert.deepEqual(codes(stale), ['SESSION_STALE'])
  assert.ok(stale[0].why.includes('s1'))

  const offline = propose({ tasks: [baseTask({ stage: 'execution', sessions: [{ sessionId: 's2', state: 'offline', staleMin: 31 }] })] })
  assert.deepEqual(codes(offline), ['SESSION_OFFLINE'])
  assert.equal(offline[0].severity, 'high')

  const quiet = propose({ tasks: [baseTask({ stage: 'execution', sessions: [{ sessionId: 's3', state: 'running', staleMin: 1 }] })] })
  assert.deepEqual(codes(quiet), [], 'running 会话不得产生建议')
})

test('代码集冻结且全部被覆盖', () => {
  assert.deepEqual([...PROPOSAL_CODES].sort(), ['MISSING_DOD', 'PLAN_COMPLETE_STUCK', 'READY_TO_ACCEPT', 'SESSION_OFFLINE', 'SESSION_STALE'])
  for (const code of PROPOSAL_CODES) assert.equal(typeof code, 'string')
})

test('只读不变量：proposals.js 不 import 账本/DB/watch，也不含写事务', () => {
  const source = fs.readFileSync(new URL('../lib/src/proposals.js', import.meta.url), 'utf8')
  assert.deepEqual([...source.matchAll(/from '([^']+)'/g)].map(match => match[1]), [], 'proposals.js 必须零 import')
  for (const banned of ['BEGIN IMMEDIATE', 'INSERT INTO', 'UPDATE big_task', 'DELETE FROM', 'node:sqlite']) {
    assert.equal(source.includes(banned), false, 'proposals.js 不得出现 ' + banned)
  }
  assert.equal(/\.(db|dbPath)/.test(source), false, 'proposals.js 不得接收数据库')
})
