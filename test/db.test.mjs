import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeDb, migrate, openDb, readPragmas, readSchemaVersion } from '../lib/src/db.js'
import { STAGES } from '../lib/src/schema.js'

function tempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'utb-db-'))
  return { dir, dbPath: path.join(dir, 'board.sqlite') }
}

test('首次启动建表并让 PRAGMA 生效（回读断言）', async () => {
  const { dir, dbPath } = tempDbPath()
  const db = await openDb(dbPath)
  try {
    const pragmas = readPragmas(db)
    assert.equal(String(pragmas.journalMode).toLowerCase(), 'wal')
    assert.equal(Number(pragmas.busyTimeout), 3000)
    assert.equal(Number(pragmas.synchronous), 1)
    assert.equal(Number(pragmas.foreignKeys), 1)
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name)
    for (const name of ['big_task', 'binding', 'event', 'meta', 'plan_cache']) {
      assert.ok(tables.includes(name), `缺少表 ${name}：${tables.join(',')}`)
    }
    assert.equal(readSchemaVersion(db), 3)
  } finally {
    closeDb(db)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('迁移幂等：连开两次不重复建表、不丢数据、版本单调', async () => {
  const { dir, dbPath } = tempDbPath()
  const first = await openDb(dbPath)
  first.prepare("INSERT INTO meta (key, value) VALUES ('probe', 'kept')").run()
  closeDb(first)
  const second = await openDb(dbPath)
  try {
    assert.equal(readSchemaVersion(second), 3)
    assert.equal(migrate(second).migrated, false)
    assert.equal(second.prepare("SELECT value FROM meta WHERE key = 'probe'").get().value, 'kept')
  } finally {
    closeDb(second)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('更高的 schema_version 被拒（禁止降级）', async () => {
  const { dir, dbPath } = tempDbPath()
  const db = await openDb(dbPath)
  try {
    db.prepare("UPDATE meta SET value = '99' WHERE key = 'schema_version'").run()
    assert.throws(() => migrate(db), error => error.code === 'SCHEMA_TOO_NEW')
  } finally {
    closeDb(db)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('非法 stage 被 CHECK 约束拒绝', async () => {
  const { dir, dbPath } = tempDbPath()
  const db = await openDb(dbPath)
  try {
    assert.throws(() => db.prepare(`INSERT INTO big_task
      (id, title, stage, source, created_at, updated_at) VALUES ('x', 't', 'bogus', 'manual', 1, 1)`).run())
  } finally {
    closeDb(db)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('event.cursor 严格递增且无空洞', async () => {
  const { dir, dbPath } = tempDbPath()
  const db = await openDb(dbPath)
  try {
    const insert = db.prepare('INSERT INTO event (task_id, kind, actor, payload, at) VALUES (?, ?, ?, ?, ?)')
    insert.run('t1', 'task.created', 'test', '{}', 1)
    insert.run('t1', 'task.updated', 'test', '{}', 2)
    insert.run('t1', 'stage.moved', 'test', '{}', 3)
    const cursors = db.prepare('SELECT cursor FROM event ORDER BY cursor ASC').all().map(row => Number(row.cursor))
    assert.deepEqual(cursors, [1, 2, 3])
  } finally {
    closeDb(db)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('V2→V3：重建表时不丢绑定与计划缓存（外键级联是这里唯一的真实风险）', async () => {
  const { dir, dbPath } = tempDbPath()
  const db = await openDb(dbPath)
  try {
    /* Seed a V2-shaped row set: one card, one binding, one plan cache. The
       CHECK constraint on a V3 table would reject 'concept', so the seed runs
       through the columns the migration itself copies. */
    const now = Date.now()
    db.prepare(`INSERT INTO big_task (id, title, stage, source, created_at, updated_at)
      VALUES ('t1', '旧卡', 'plan', 'plan', ?, ?)`).run(now, now)
    db.prepare(`INSERT INTO binding (id, task_id, session_id, bound_at)
      VALUES ('b1', 't1', 'sess-1', ?)`).run(now)
    db.prepare(`INSERT INTO plan_cache (task_id, plan_slug, tasks_total, tasks_done, scanned_at)
      VALUES ('t1', 'demo', 4, 2, ?)`).run(now)
    /* Rewind to V2 so the V3 rebuild actually runs, exactly as it will on the
       live ledger after the upgrade. */
    db.prepare("UPDATE meta SET value = '2' WHERE key = 'schema_version'").run()

    const result = migrate(db)
    assert.equal(result.migrated, true)
    assert.equal(readSchemaVersion(db), 3)

    assert.equal(db.prepare('SELECT COUNT(*) c FROM big_task').get().c, 1)
    assert.equal(db.prepare('SELECT COUNT(*) c FROM binding').get().c, 1, '重建表不得级联删掉绑定')
    assert.equal(db.prepare('SELECT COUNT(*) c FROM plan_cache').get().c, 1, '重建表不得级联删掉计划缓存')
    assert.equal(db.prepare("SELECT stage FROM big_task WHERE id = 't1'").get().stage, 'plan', '其他阶段原样保留')

    /* The rebuilt table accepts every zone of the new five and rejects the
       retired one — this is the assertion that fails if anyone "fixes" the
       migration by keeping the old CHECK. */
    for (const stage of STAGES) {
      db.prepare(`INSERT INTO big_task (id, title, stage, source, created_at, updated_at)
        VALUES (?, ?, ?, 'manual', 1, 1)`).run('probe-' + stage, 'probe', stage)
    }
    assert.throws(() => db.prepare(`INSERT INTO big_task (id, title, stage, source, created_at, updated_at)
      VALUES ('probe-old', 'p', 'concept', 'manual', 1, 1)`).run(), 'concept 已退休，必须被 CHECK 拒绝')
    /* Foreign keys are back on after the rebuild. */
    assert.equal(Number(readPragmas(db).foreignKeys), 1)
  } finally {
    closeDb(db)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
