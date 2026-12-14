import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openDb, closeDb } from '../lib/src/db.js'
import { createTask, getTask, listTasks, moveStage, readEvents } from '../lib/src/ledger.js'
import { archiveCandidates, archiveCard, archiveSweep, restoreCard } from '../lib/src/archive.js'
import { tempDir } from './lib/harness.mjs'

const DAY = 86_400_000

function makeBoard(windowDays = 30) {
  const workspace = tempDir('utb-archive-ws-')
  const dataDir = tempDir('utb-archive-db-')
  const planRoot = path.join(workspace, '.agents', 'plans', 'alpha')
  fs.mkdirSync(planRoot, { recursive: true })
  fs.writeFileSync(path.join(planRoot, 'tasks.md'), '- [x] a\n', 'utf8')
  return { workspace, dataDir, planRoot, windowDays }
}

async function openBoard(board) {
  const db = await openDb(path.join(board.dataDir, 'board.sqlite'))
  return db
}

/**
 * One card per plan slug: `plan_root` carries a UNIQUE index, so two cards on
 * the same directory would be a duplicate rather than a second done card.
 */
function seedDone(db, board, { title = '已完成的计划', doneAt, slug } = {}) {
  const planSlug = slug || 'plan-' + Math.random().toString(36).slice(2, 8)
  const planRoot = path.join(board.workspace, '.agents', 'plans', planSlug)
  fs.mkdirSync(planRoot, { recursive: true })
  fs.writeFileSync(path.join(planRoot, 'tasks.md'), '- [x] a\n', 'utf8')
  const created = createTask(db, {
    title,
    objective: '目标文字足够八个字',
    acceptance: '验收',
    stage: 'done',
    source: 'plan',
    planSlug,
    planRoot,
    workspace: board.workspace,
    actor: 'human',
  })
  assert.equal(created.ok, true)
  const id = created.task.id
  // `done_at` is what the archive window measures; the create path stamps it,
  // this test backdates it so the clock is the only variable.
  db.prepare('UPDATE big_task SET done_at = ? WHERE id = ?').run(doneAt ?? null, id)
  return { id, planSlug, planRoot }
}

test('archiveCandidates：只挑超窗且未归档的完成卡，窗口 ≤0 时一枚都不挑', async () => {
  const board = makeBoard()
  const db = await openBoard(board)
  try {
    const now = Date.UTC(2026, 5, 1)
    const old = seedDone(db, board, { title: '老卡', doneAt: now - 40 * DAY })
    const fresh = seedDone(db, board, { title: '新卡', doneAt: now - 3 * DAY })
    const cards = listTasks(db, { limit: 100 })

    const picked = archiveCandidates(cards, 30, now).map(card => card.id)
    assert.deepEqual(picked, [old.id])
    assert.equal(archiveCandidates(cards, 0, now).length, 0)
    assert.equal(archiveCandidates(cards, 60, now).length, 0, '窗口放到 60 天时两枚都在窗内')

    assert.equal(cards.find(card => card.id === fresh.id).archivedAt, null, '新卡没有被归档')
  } finally {
    closeDb(db)
    fs.rmSync(board.workspace, { recursive: true, force: true })
    fs.rmSync(board.dataDir, { recursive: true, force: true })
  }
})

test('archiveCard：计划目录移到 .archive/<slug>，账本记 archived_at 并留事件', async () => {
  const board = makeBoard()
  const db = await openBoard(board)
  try {
    const now = Date.UTC(2026, 5, 1)
    const { id, planRoot } = seedDone(db, board, { title: '归档我', doneAt: now - 40 * DAY })
    const task = getTask(db, id)
    assert.ok(fs.existsSync(planRoot))

    const result = archiveCard({ db, task, now })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.moved, true)
    const target = path.join(board.workspace, '.archive', path.basename(planRoot))
    assert.equal(result.to, target)
    assert.equal(fs.existsSync(planRoot), false, '原计划目录必须已经挪走')
    assert.equal(fs.existsSync(path.join(target, 'tasks.md')), true)

    const after = getTask(db, id)
    assert.equal(after.archivedAt, now)
    assert.equal(after.archivedPath, target)
    assert.equal(after.planRoot, target)
    const events = readEvents(db, { since: 0, limit: 200 }).filter(event => event.kind === 'task.archived')
    assert.equal(events.length, 1)
    assert.equal(events[0].payload.op, 'archive')
    assert.equal(events[0].payload.moved, true)
  } finally {
    closeDb(db)
    fs.rmSync(board.workspace, { recursive: true, force: true })
    fs.rmSync(board.dataDir, { recursive: true, force: true })
  }
})

test('archiveCard：手动卡没有计划目录时只落账本标记，不报错', async () => {
  const board = makeBoard()
  const db = await openBoard(board)
  try {
    const now = Date.UTC(2026, 5, 1)
    const created = createTask(db, { title: '手工卡', stage: 'done', source: 'manual', actor: 'human' })
    const id = created.task.id
    db.prepare('UPDATE big_task SET done_at = ? WHERE id = ?').run(now - 40 * DAY, id)
    const result = archiveCard({ db, task: getTask(db, id), now })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.moved, false)
    assert.equal(getTask(db, id).archivedAt, now)
  } finally {
    closeDb(db)
    fs.rmSync(board.workspace, { recursive: true, force: true })
    fs.rmSync(board.dataDir, { recursive: true, force: true })
  }
})

test('restoreCard：把目录搬回 .agents/plans 并清掉归档标记', async () => {
  const board = makeBoard()
  const db = await openBoard(board)
  try {
    const now = Date.UTC(2026, 5, 1)
    const { id, planRoot } = seedDone(db, board, { title: '还原我', doneAt: now - 40 * DAY })
    assert.equal(archiveCard({ db, task: getTask(db, id), now }).ok, true)
    const archived = getTask(db, id)
    assert.ok(fs.existsSync(archived.archivedPath))

    const restored = restoreCard({ db, task: archived, now: now + DAY })
    assert.equal(restored.ok, true, JSON.stringify(restored))
    assert.equal(restored.moved, true)
    assert.equal(fs.existsSync(planRoot), true)
    assert.equal(fs.existsSync(path.join(planRoot, 'tasks.md')), true)
    const back = getTask(db, id)
    assert.equal(back.archivedAt, null)
    assert.equal(back.archivedPath, '')
    assert.equal(back.planRoot, planRoot)
    const events = readEvents(db, { since: 0, limit: 200 }).filter(event => event.kind === 'task.archived')
    assert.deepEqual(events.map(event => event.payload.op).sort(), ['archive', 'restore'])
  } finally {
    closeDb(db)
    fs.rmSync(board.workspace, { recursive: true, force: true })
    fs.rmSync(board.dataDir, { recursive: true, force: true })
  }
})

test('archiveSweep：批量归档只挑超窗卡，重复跑不重复搬', async () => {
  const board = makeBoard()
  const db = await openBoard(board)
  try {
    const now = Date.UTC(2026, 5, 1)
    const old = seedDone(db, board, { title: '老卡', doneAt: now - 45 * DAY })
    const fresh = seedDone(db, board, { title: '新卡', doneAt: now - 2 * DAY })

    const first = archiveSweep({ db, windowDays: 30, now })
    assert.equal(first.archived.length, 1)
    assert.equal(first.archived[0].id, old.id)
    assert.equal(first.failed.length, 0)
    assert.equal(getTask(db, fresh.id).archivedAt, null)

    const second = archiveSweep({ db, windowDays: 30, now })
    assert.equal(second.checked, 0, '已归档的卡不再进候选，重复跑是空操作')
    assert.equal(second.archived.length, 0)
  } finally {
    closeDb(db)
    fs.rmSync(board.workspace, { recursive: true, force: true })
    fs.rmSync(board.dataDir, { recursive: true, force: true })
  }
})
