/**
 * Five zones, in order. Hard gates live in `src/zones.js`.
 *
 * `concept` is gone: a card is born in `requirements` (a human may still type
 * two lines there), and `parked` sits between execution and done so a human can
 * shelve work without pretending it is finished.
 */
export const STAGES = Object.freeze(['requirements', 'plan', 'execution', 'parked', 'done'] as const)

/** A zone name, derived from the frozen list so the two can never drift. */
export type Stage = (typeof STAGES)[number]

/** The one zone that carries no gate to enter: shelving is a human decision. */
export const PARKED_STAGE: Stage = 'parked'

/** Card origin. `plan` cards are imported from `.agents/plans/<slug>/`. */
export const SOURCES = Object.freeze(['plan', 'manual', 'model'] as const)

/** Card origin, derived from the frozen list. */
export type Source = (typeof SOURCES)[number]

/**
 * Monotonic schema version. Forward-only: a DB at a higher version is refused,
 * never downgraded (see `migrate()` in `src/db.js`).
 */
export const SCHEMA_VERSION: 3 = 3

/** Audit event kinds. The ledger appends exactly one event per write operation. */
export const EVENT_KINDS: readonly string[] = Object.freeze([
  'task.created',
  'task.updated',
  'task.archived',
  'task.deleted',
  'stage.moved',
  'stage.rejected',
  'binding.added',
  'binding.removed',
  'plan.scanned',
  'task.resume',
])

/** DDL for schema V1. Frozen once 0.1.0 ships; later versions add, never rewrite. */
export const SCHEMA_V1_STATEMENTS: readonly string[] = Object.freeze([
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
 * V3 — five zones. SQLite cannot drop a CHECK constraint, so the only honest
 * route is a table rebuild: create the new shape, copy every row (mapping the
 * retired `concept` onto `requirements`), drop the old table, rename, and
 * rebuild its indexes.
 *
 * `binding.task_id` and `plan_cache.task_id` reference `big_task(id)` with
 * ON DELETE CASCADE, so the DROP would silently delete bindings and plan
 * caches while foreign keys are on. `migrate()` therefore turns them off for
 * the duration of this transaction and asserts the row counts afterwards.
 */
const V3_COLUMNS: string = `seq, id, title, objective, requirements, acceptance, stage,
  source, plan_slug, plan_root, workspace, created_by, updated_by, revision,
  created_at, updated_at, done_at, archived_at, archived_path`

export const SCHEMA_V3_STATEMENTS: readonly string[] = Object.freeze([
  `CREATE TABLE big_task_v3 (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    objective TEXT NOT NULL DEFAULT '',
    requirements TEXT NOT NULL DEFAULT '',
    acceptance TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL CHECK (stage IN ('requirements', 'plan', 'execution', 'parked', 'done')),
    source TEXT NOT NULL CHECK (source IN ('plan', 'manual', 'model')),
    plan_slug TEXT NOT NULL DEFAULT '',
    plan_root TEXT NOT NULL DEFAULT '',
    workspace TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    done_at INTEGER,
    archived_at INTEGER,
    archived_path TEXT NOT NULL DEFAULT ''
  )`,
  `INSERT INTO big_task_v3 (${V3_COLUMNS})
    SELECT seq, id, title, objective, requirements, acceptance,
      CASE WHEN stage = 'concept' THEN 'requirements' ELSE stage END,
      source, plan_slug, plan_root, workspace, created_by, updated_by, revision,
      created_at, updated_at, done_at, archived_at, archived_path
    FROM big_task`,
  'DROP TABLE big_task',
  'ALTER TABLE big_task_v3 RENAME TO big_task',
  'CREATE INDEX IF NOT EXISTS idx_task_stage ON big_task(stage, seq)',
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_task_plan_root ON big_task(plan_root) WHERE plan_root <> ''",
])

/**
 * V2 — done-zone archiving. `archived_at` is set when a card is moved out of the
 * done list into `<workspace>/.archive/<slug>`; `archived_path` records where the
 * plan directory went so the board can still open/restore it.
 */
export const SCHEMA_V2_STATEMENTS: readonly string[] = Object.freeze([
  'ALTER TABLE big_task ADD COLUMN archived_at INTEGER',
  "ALTER TABLE big_task ADD COLUMN archived_path TEXT NOT NULL DEFAULT ''",
])
