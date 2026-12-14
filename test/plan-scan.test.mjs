import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openTestDb, planMarkdown, tempDir } from './lib/harness.mjs'
import { importPlans, refreshPlanCache, scanPlans } from '../lib/src/plan-scan.js'
import { listTasks, readEvents } from '../lib/src/ledger.js'

function writePlan(workspace, slug, { tasks, spec = true, checklist = true } = {}) {
  const root = path.join(workspace, '.agents', 'plans', slug)
  fs.mkdirSync(root, { recursive: true })
  if (tasks !== null) fs.writeFileSync(path.join(root, 'tasks.md'), tasks ?? planMarkdown({ total: 3, done: 1 }), 'utf8')
  if (spec) fs.writeFileSync(path.join(root, 'spec.md'), `# Spec: ${slug} 的规格\n`, 'utf8')
  if (checklist) fs.writeFileSync(path.join(root, 'checklist.md'), '# Checklist\n## Must Pass\n- [ ] 一条\n', 'utf8')
  return root
}

test('扫描只收含 tasks.md 的计划目录，按 slug 精确定位', () => {
  const workspace = tempDir('utb-plans-')
  try {
    writePlan(workspace, 'alpha')
    writePlan(workspace, 'beta', { tasks: null })
    writePlan(workspace, 'gamma', { spec: false })
    const plans = scanPlans(workspace)
    assert.deepEqual(plans.map(plan => plan.slug), ['alpha', 'gamma'])
    assert.equal(plans[0].hasSpec, true)
    assert.equal(plans[1].hasSpec, false)
    assert.equal(plans[1].hasChecklist, true)
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('导入建卡进计划区、幂等、标题取 spec', async () => {
  const env = await openTestDb()
  const workspace = tempDir('utb-import-')
  try {
    writePlan(workspace, 'alpha')
    writePlan(workspace, 'gamma', { spec: false })
    const first = importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
    assert.equal(first.created.length, 2)
    assert.equal(first.plans.length, 2)
    assert.deepEqual(first.created.map(task => task.code), ['UT-1', 'UT-2'])
    const tasks = listTasks(env.db)
    assert.ok(tasks.every(task => task.stage === 'plan'))
    assert.ok(tasks.every(task => task.source === 'plan'))
    assert.equal(tasks[0].title, 'alpha 的规格')
    assert.equal(tasks[1].title, 'gamma')

    const second = importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
    assert.equal(second.created.length, 0)
    assert.equal(listTasks(env.db).length, 2)
    const scanned = readEvents(env.db, { since: 0 }).filter(event => event.kind === 'plan.scanned')
    assert.ok(scanned.length >= 2)
  } finally {
    env.cleanup()
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('mtime 未变不重解析；改文件后重扫并更新 plan_cache', async () => {
  const env = await openTestDb()
  const workspace = tempDir('utb-refresh-')
  try {
    const root = writePlan(workspace, 'alpha', { tasks: planMarkdown({ total: 4, done: 1 }) })
    importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
    const task = listTasks(env.db)[0]
    const tasksPath = path.join(root, 'tasks.md')

    let reads = 0
    const spyIo = {
      readFileSync(...args) {
        reads += 1
        return fs.readFileSync(...args)
      },
    }
    const unchanged = refreshPlanCache(env.db, task.id, { io: spyIo })
    assert.equal(unchanged.parsed, false)
    assert.equal(unchanged.cached, true)
    assert.equal(reads, 0, 'mtime 未变时不得再读文件')

    fs.writeFileSync(tasksPath, planMarkdown({ total: 4, done: 3 }), 'utf8')
    const future = Date.now() / 1000 + 5
    fs.utimesSync(tasksPath, future, future)
    const changed = refreshPlanCache(env.db, task.id, { io: spyIo })
    assert.equal(changed.parsed, true)
    assert.equal(changed.cache.tasksTotal, 4)
    assert.equal(changed.cache.tasksDone, 3)
    const events = readEvents(env.db, { since: 0 }).filter(event => event.kind === 'plan.scanned')
    assert.equal(events[events.length - 1].payload.tasksDone, 3)
  } finally {
    env.cleanup()
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('空 tasks.md 的计划卡不算可推进（plan.ok=false）', async () => {
  const env = await openTestDb()
  const workspace = tempDir('utb-empty-')
  try {
    writePlan(workspace, 'alpha', { tasks: '# Tasks\n\n## Phase 1: 空\n\n没有条目\n' })
    const summary = importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
    assert.equal(summary.created.length, 1)
    const cache = refreshPlanCache(env.db, summary.created[0].id)
    assert.equal(cache.ok, true)
    assert.equal(cache.cache.tasksTotal, 0)
    assert.equal(cache.cache.ok, false)
  } finally {
    env.cleanup()
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('同一 workspace 多个计划目录互不串', async () => {
  const env = await openTestDb()
  const workspace = tempDir('utb-multi-')
  try {
    writePlan(workspace, 'alpha', { tasks: planMarkdown({ total: 2, done: 2 }) })
    writePlan(workspace, 'beta', { tasks: planMarkdown({ total: 5, done: 1 }) })
    importPlans(env.db, { workspaces: [workspace], actor: 'scan' })
    const tasks = listTasks(env.db)
    const alpha = tasks.find(task => task.planSlug === 'alpha')
    const beta = tasks.find(task => task.planSlug === 'beta')
    const alphaCache = refreshPlanCache(env.db, alpha.id).cache
    const betaCache = refreshPlanCache(env.db, beta.id).cache
    assert.equal(alphaCache.tasksTotal, 2)
    assert.equal(alphaCache.tasksDone, 2)
    assert.equal(betaCache.tasksTotal, 5)
    assert.equal(betaCache.tasksDone, 1)
  } finally {
    env.cleanup()
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})
