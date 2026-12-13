/** Five zones, in order. Hard gates live in `src/zones.js`. */
export const STAGES = Object.freeze(['concept', 'requirements', 'plan', 'execution', 'done'])

/** Card origin. `plan` cards are imported from `.agents/plans/<slug>/`. */
export const SOURCES = Object.freeze(['plan', 'manual', 'model'])

/**
 * Monotonic schema version. Forward-only: a DB at a higher version is refused,
 * never downgraded (see `migrate()` in `src/db.js`).
 */
export const SCHEMA_VERSION = 2

/** Audit event kinds. The ledger appends exactly one event per write operation. */
export const EVENT_KINDS = Object.freeze([
  'task.created',
  'task.updated',
  'task.archived',
  'task.deleted',
  'stage.moved',
  'stage.rejected',
  'binding.added',
  'binding.removed',
  'plan.scanned',
])

/** DDL for schema V1. Frozen once 0.1.0 ships; later versions add, never rewrite. */
export const SCHEMA_V1_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS big_task (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    objective TEXT NOT NULL DEFAULT '',
    requirements TEXT NOT NULL DEFAULT '',
    acceptance TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL CHECK (stage IN ('concept', 'requirements', 'plan', 'execution', 'done')),
    source TEXT NOT NULL CHECK (source IN ('plan', 'manual', 'model')),
    plan_slug TEXT NOT NULL DEFAULT '',
    plan_root TEXT NOT NULL DEFAULT '',
    workspace TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    done_at INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS idx_task_stage ON big_task(stage, seq)',
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_task_plan_root ON big_task(plan_root) WHERE plan_root <> ''",
  `CREATE TABLE IF NOT EXISTS binding (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES big_task(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    session_title TEXT NOT NULL DEFAULT '',
    bound_by TEXT NOT NULL DEFAULT '',
    bound_at INTEGER NOT NULL,
    UNIQUE (task_id, session_id)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_binding_session ON binding(session_id)',
  'CREATE INDEX IF NOT EXISTS idx_binding_task ON binding(task_id)',
  `CREATE TABLE IF NOT EXISTS event (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL DEFAULT '{}',
    at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_event_task ON event(task_id, cursor)',
  `CREATE TABLE IF NOT EXISTS plan_cache (
    task_id TEXT PRIMARY KEY REFERENCES big_task(id) ON DELETE CASCADE,
    plan_slug TEXT NOT NULL DEFAULT '',
    tasks_total INTEGER NOT NULL DEFAULT 0,
    tasks_done INTEGER NOT NULL DEFAULT 0,
    checklist_total INTEGER NOT NULL DEFAULT 0,
    checklist_done INTEGER NOT NULL DEFAULT 0,
    phases TEXT NOT NULL DEFAULT '[]',
    current_phase TEXT NOT NULL DEFAULT '',
    next_items TEXT NOT NULL DEFAULT '[]',
    plan_mtime INTEGER NOT NULL DEFAULT 0,
    scanned_at INTEGER NOT NULL DEFAULT 0
  )`,
])

/**
 * V2 — done-zone archiving. `archived_at` is set when a card is moved out of the
 * done list into `<workspace>/.archive/<slug>`; `archived_path` records where the
 * plan directory went so the board can still open/restore it.
 */
export const SCHEMA_V2_STATEMENTS = Object.freeze([
  'ALTER TABLE big_task ADD COLUMN archived_at INTEGER',
  "ALTER TABLE big_task ADD COLUMN archived_path TEXT NOT NULL DEFAULT ''",
])
