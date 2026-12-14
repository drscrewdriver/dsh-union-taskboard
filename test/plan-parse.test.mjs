import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { normalizeText, parseChecklist, parseSpecTitle, parseTasks } from '../lib/src/plan-parse.js'

const TASKS_LF = [
  '# Tasks',
  '',
  '## Phase 1: 骨架',
  '',
  '- [x] task_1.1: 建仓 ✅（验证：node -v；2026-12-08）',
  '- [ ] task_1.2: 清单',
  '  - 交付物：package.json',
  '',
  '## Phase 2: 账本',
  '',
  '- [ ] task_2.1: 建库',
  '',
].join('\n')

test('解析 Phase 标题与勾选表（完成态后缀不影响计数）', () => {
  const parsed = parseTasks(TASKS_LF)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.total, 3)
  assert.equal(parsed.done, 1)
  assert.equal(parsed.phases.length, 2)
  assert.deepEqual(parsed.phases[0], { name: '骨架', index: 1, total: 2, done: 1 })
  assert.deepEqual(parsed.phases[1], { name: '账本', index: 2, total: 1, done: 0 })
  assert.equal(parsed.currentPhase, '骨架')
  assert.equal(parsed.nextItems[0].text, 'task_1.2: 清单')
  assert.equal(parsed.nextItems[1].phase, '账本')
})

test('CRLF 与 BOM 解析结果与 LF 逐字段相等', () => {
  const crlf = '\ufeff' + TASKS_LF.replace(/\n/g, '\r\n')
  assert.deepEqual(parseTasks(crlf), parseTasks(TASKS_LF))
  assert.equal(normalizeText('\ufeffa\r\nb\rc'), 'a\nb\nc')
})

test('空 tasks.md 不是可推进的计划区卡', () => {
  const parsed = parseTasks('')
  assert.equal(parsed.ok, false)
  assert.equal(parsed.total, 0)
  assert.equal(parsed.done, 0)
})

test('checklist 只统计各自小节，跑题清单不串', () => {
  const text = [
    '# Checklist',
    '## Must Pass',
    '- [x] 一条必须过的',
    '- [ ] 另一条必须过的',
    '## Should Pass',
    '- [x] 建议项',
    '## 明确不做',
    '- [ ] 这条不计入',
  ].join('\n')
  const parsed = parseChecklist(text)
  assert.equal(parsed.mustPass.total, 2)
  assert.equal(parsed.mustPass.done, 1)
  assert.equal(parsed.shouldPass.total, 1)
  assert.equal(parsed.shouldPass.done, 1)
  assert.equal(parseChecklist('没有小节').mustPass.total, 0)
  assert.equal(parseChecklist('没有小节').ok, false)
})

test('spec 标题用于导入卡的标题', () => {
  assert.equal(parseSpecTitle('# Spec: 大任务板 × progress-union 子进度\n'), '大任务板 × progress-union 子进度')
  assert.equal(parseSpecTitle('# 普通标题'), '普通标题')
  assert.equal(parseSpecTitle(''), '')
})

test('真实 codeplan 工件可解析（本仓开工计划）', () => {
  const planPath = fileURLToPath(new URL('../../../.agents/plans/union-taskboard/tasks.md', import.meta.url))
  if (!fs.existsSync(planPath)) return
  const parsed = parseTasks(fs.readFileSync(planPath, 'utf8'))
  assert.equal(parsed.ok, true)
  assert.ok(parsed.total >= 30, `真实计划条目数应 >= 30，实际 ${parsed.total}`)
  assert.ok(parsed.done <= parsed.total)
  assert.ok(parsed.phases.length >= 5, `真实计划阶段数应 >= 5，实际 ${parsed.phases.length}`)
})
