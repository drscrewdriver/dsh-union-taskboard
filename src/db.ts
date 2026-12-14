import fs from 'node:fs'
import path from 'node:path'
import { SCHEMA_VERSION, SCHEMA_V1_STATEMENTS, SCHEMA_V2_STATEMENTS, SCHEMA_V3_STATEMENTS } from './schema.js'

/**
 * The slice of `node:sqlite` this plugin uses. Declared structurally instead of
 * importing the experimental module types, so a `@types/node` bump cannot change
 * what the ledger compiles against.
 */
export interface SqliteStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined
  run(...params: unknown[]): unknown
  all(...params: unknown[]): Record<string, unknown>[]
}

export interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDatabase
}

let sqliteModule: SqliteModule | undefined

/**
 * Load `node:sqlite` lazily so a host without it still loads the plugin and
 * reports `SQLITE_UNAVAILABLE` instead of failing the whole fiber.
 * @returns the `node:sqlite` module namespace
 */
export async function loadSqlite(): Promise<SqliteModule> {
  if (!sqliteModule) sqliteModule = (await import('node:sqlite')) as unknown as SqliteModule
  return sqliteModule
}

/** PRAGMAs that must be in effect before any statement runs. */
export function applyPragmas(db: SqliteDatabase): void {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 3000')
  db.exec('PRAGMA foreign_keys = ON')
}

export interface PragmaSnapshot {
  journalMode: unknown
  synchronous: unknown
  busyTimeout: unknown
  foreignKeys: unknown
}

/**
 * Read the PRAGMAs back. Assertions run against these values, not against the
 * statements we issued, so a silently ignored PRAGMA cannot pass a test.
 * @param db - open DatabaseSync
 * @returns the effective pragma values
 */
export function readPragmas(db: SqliteDatabase): PragmaSnapshot {
  const one = (sql: string): unknown => {
    const row = db.prepare(sql).get()
    return row ? Object.values(row)[0] : null
  }
  return {
    journalMode: one('PRAGMA journal_mode'),
    synchronous: one('PRAGMA synchronous'),
    busyTimeout: one('PRAGMA busy_timeout'),
    foreignKeys: one('PRAGMA foreign_keys'),
  }
}

function ensureMetaTable(db: SqliteDatabase): void {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
}

/**
 * Current `meta.schema_version`; 0 when the DB is fresh.
 * @param db - open DatabaseSync
 * @returns schema version stored in the DB
 */
export function readSchemaVersion(db: SqliteDatabase): number {
  ensureMetaTable(db)
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
  const version = row ? Number(row.value) : 0
  return Number.isFinite(version) ? version : 0
}

function writeSchemaVersion(db: SqliteDatabase, version: number): void {
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(String(version))
}

export interface MigrateResult {
  version: number
  migrated: boolean
}

/**
 * Apply forward migrations. Idempotent: a second call with the same version is a
 * no-op, and a DB newer than this build is refused rather than downgraded.
 * @param db - open DatabaseSync
 * @returns `{ version, migrated }`
 */
export function migrate(db: SqliteDatabase): MigrateResult {
  const current = readSchemaVersion(db)
  if (current > SCHEMA_VERSION) {
    throw Object.assign(new Error(`schema_version ${current} 高于本插件支持的 ${SCHEMA_VERSION}，请升级插件`), {
      code: 'SCHEMA_TOO_NEW',
      current,
      supported: SCHEMA_VERSION,
    })
  }
  if (current === SCHEMA_VERSION) {
    for (const statement of SCHEMA_V1_STATEMENTS) db.exec(statement)
    return { version: current, migrated: false }
  }
  // V1 is idempotent (`CREATE ... IF NOT EXISTS`); V2 adds columns, so it only
  // ever runs for a DB that is below it. V3 rebuilds the table, which cascades
  // through the two foreign keys unless they are off for the duration.
  const steps: string[] = []
  if (current === 0) steps.push(...SCHEMA_V1_STATEMENTS)
  if (current < 2) steps.push(...SCHEMA_V2_STATEMENTS)
  const rebuilding = current < 3
  if (rebuilding) steps.push(...SCHEMA_V3_STATEMENTS)
  const foreignKeysWereOn = readingForeignKeys(db)
  if (rebuilding && foreignKeysWereOn) db.exec('PRAGMA foreign_keys = OFF')
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const statement of steps) db.exec(statement)
    writeSchemaVersion(db, SCHEMA_VERSION)
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* the transaction may already be closed by SQLite */ }
    if (rebuilding && foreignKeysWereOn) db.exec('PRAGMA foreign_keys = ON')
    throw error
  }
  if (rebuilding && foreignKeysWereOn) db.exec('PRAGMA foreign_keys = ON')
  return { version: SCHEMA_VERSION, migrated: true }
}

function readingForeignKeys(db: SqliteDatabase): boolean {
  const row = db.prepare('PRAGMA foreign_keys').get()
  return Boolean(row && Number(Object.values(row)[0]) === 1)
}

/**
 * Open (creating parent directories) and migrate the ledger.
 * @param dbPath - absolute path, or `:memory:` for tests
 * @returns open DatabaseSync
 */
export async function openDb(dbPath: string): Promise<SqliteDatabase> {
  if (!dbPath || typeof dbPath !== 'string') throw Object.assign(new Error('dbPath 不能为空'), { code: 'INVALID_DB_PATH' })
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const { DatabaseSync } = await loadSqlite()
  const db = new DatabaseSync(dbPath)
  applyPragmas(db)
  migrate(db)
  return db
}

/** Close without throwing when the handle is already gone. */
export function closeDb(db: SqliteDatabase | null | undefined): void {
  if (!db || typeof db.close !== 'function') return
  try { db.close() } catch { /* an already-closed handle is not an error here */ }
}
