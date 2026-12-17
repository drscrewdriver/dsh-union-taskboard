import { randomUUID } from 'node:crypto'
import { EVENT_KINDS, SOURCES, STAGES } from './schema.js'
import type { Stage, Source } from './schema.js'
import type { SqliteDatabase } from './db.js'

/** Event kinds, re-exported so callers never hand-write a string. */
export const EVENT: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(EVENT_KINDS.map(kind => [kind.toUpperCase().replace(/[^A-Z]+/g, '_'), kind])),
)

/** Readable card id derived from `seq`: `UT-1`, `UT-2`, … */
export function taskCode(seq: unknown): string {
  return `UT-${Number(seq)}`
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? fallback : String(value)
}

function nowMs(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : Date.now()
}

/** The shape `node:sqlite` returns from `run()`; declared locally to stay decoupled. */
interface RunInfo {
  changes?: number | bigint
  lastInsertRowid?: number | bigint
}

/** `EventRow` as it is stored; `payload` is a JSON string in the row and an object after read. */
export interface EventInput {
  taskId?: unknown
  kind?: unknown
  actor?: unknown
  payload?: unknown
  at?: unknown
}

/** One parsed audit row, oldest first. */
export interface EventRow {
  cursor: number
  taskId: unknown
  kind: unknown
  actor: unknown
  payload: unknown
  at: number
}

/** `readEvents` paging input. */
export interface ReadEventsInput {
  since?: unknown
  limit?: unknown
}

/**
 * Run `fn` inside `BEGIN IMMEDIATE` … `COMMIT`, rolling back on throw.
 * @param db - open DatabaseSync
 * @param fn - synchronous work to run inside the transaction
 * @returns whatever `fn` returns
 */
export function withTransaction<T>(db: SqliteDatabase, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* SQLite may have closed the transaction already */ }
    throw error
  }
}

/**
 * Append one audit event and return its cursor. Callers append exactly once per
 * write operation; the cursor is the only change-notification source.
 *
 * Invariant: the returned cursor is strictly greater than every cursor returned
 * before it (SQLite `INTEGER PRIMARY KEY AUTOINCREMENT`, never reused).
 * @param db - open DatabaseSync
 * @param input - `{taskId?, kind, actor?, payload?, at?}`
 * @returns the new cursor
 */
export function appendEvent(db: SqliteDatabase, input: EventInput = {}): number {
  const kind = str(input.kind).trim()
  if (!kind) throw Object.assign(new Error('appendEvent 需要 kind'), { code: 'INVALID_EVENT' })
  if (!EVENT_KINDS.includes(kind)) throw Object.assign(new Error(`未知事件类型 ${kind}`), { code: 'INVALID_EVENT' })
  const info = db.prepare('INSERT INTO event (task_id, kind, actor, payload, at) VALUES (?, ?, ?, ?, ?)')
    .run(str(input.taskId), kind, str(input.actor), JSON.stringify(input.payload ?? {}), nowMs(input.at)) as RunInfo
  return Number(info.lastInsertRowid)
}

function serializable(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? {}))
}

/**
 * Read events after `since`, oldest first.
 * @param db - open DatabaseSync
 * @param input - `{since?, limit?}`
 * @returns event rows with parsed payloads
 */
export function readEvents(db: SqliteDatabase, input: ReadEventsInput = {}): EventRow[] {
  const since = Math.max(0, Number(input.since) || 0)
  const limit = Math.min(500, Math.max(1, Number(input.limit) || 200))
  const rows = db.prepare('SELECT cursor, task_id, kind, actor, payload, at FROM event WHERE cursor > ? ORDER BY cursor ASC LIMIT ?')
    .all(since, limit)
  return rows.map(row => ({
    cursor: Number(row.cursor),
    taskId: row.task_id,
    kind: row.kind,
    actor: row.actor,
    payload: safeJson(row.payload),
    at: Number(row.at),
  }))
}

function safeJson(text: unknown): unknown {
  try { return JSON.parse(String(text || '{}')) } catch { return {} }
}

/**
 * Highest event cursor (0 for an empty log). Monotone: a call can never return
 * less than a previous call on the same connection, because `cursor` is
 * AUTOINCREMENT and rows are never deleted.
 */
export function maxCursor(db: SqliteDatabase): number {
  const row = db.prepare('SELECT COALESCE(MAX(cursor), 0) AS cursor FROM event').get()
  return row ? Number(row.cursor) : 0
}

/** A `big_task` row as SQLite returns it (snake_case, numeric columns may be bigint). */
export interface TaskRow {
  id: string
  seq: number | string
  title: string
  objective: string
  requirements: string
  acceptance: string
  stage: string
  source: string
  plan_slug: string
  plan_root: string
  workspace: string
  created_by: string
  updated_by: string
  revision: number | string
  created_at: number | string
  updated_at: number | string
  done_at: number | string | null
  archived_at: number | string | null
  archived_path: string
}

/** The public card projection (camelCase, numbers normalised). */
export interface TaskView {
  id: string
  code: string
  seq: number
  title: string
  objective: string
  requirements: string
  acceptance: string
  stage: string
  source: string
  planSlug: string
  planRoot: string
  workspace: string
  createdBy: string
  updatedBy: string
  revision: number
  createdAt: number
  updatedAt: number
  doneAt: number | null
  archivedAt: number | null
  archivedPath: string
}

/** A `binding` row. */
export interface BindingRow {
  id: string
  task_id: string
  session_id: string
  session_title: string
  bound_by: string
  bound_at: number | string
}

/** The public binding projection. */
export interface BindingView {
  id: string
  taskId: string
  sessionId: string
  sessionTitle: string
  boundBy: string
  boundAt: number
}

/** A `plan_cache` row (JSON columns are strings in the row). */
export interface PlanCacheRow {
  task_id: string
  plan_slug: string
  tasks_total: number | string
  tasks_done: number | string
  checklist_total: number | string
  checklist_done: number | string
  phases: string
  current_phase: string
  next_items: string
  plan_mtime: number | string
  scanned_at: number | string
}

/** The public plan-cache projection. */
export interface PlanCacheView {
  taskId: string
  planSlug: string
  tasksTotal: number
  tasksDone: number
  checklistTotal: number
  checklistDone: number
  phases: unknown
  currentPhase: string
  nextItems: unknown
  planMtime: number
  scannedAt: number
  ok: boolean
}

/** Turn a `big_task` row into the public card projection. */
export function serializeTask(row: TaskRow | null | undefined): TaskView | null {
  if (!row) return null
  return {
    id: row.id,
    code: taskCode(row.seq),
    seq: Number(row.seq),
    title: row.title,
    objective: row.objective,
    requirements: row.requirements,
    acceptance: row.acceptance,
    stage: row.stage,
    source: row.source,
    planSlug: row.plan_slug,
    planRoot: row.plan_root,
    workspace: row.workspace,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    revision: Number(row.revision),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    doneAt: row.done_at === null || row.done_at === undefined ? null : Number(row.done_at),
    archivedAt: row.archived_at === null || row.archived_at === undefined ? null : Number(row.archived_at),
    archivedPath: row.archived_path || '',
  }
}

/**
 * Resolve a card by internal id or readable `UT-<seq>` code.
 * @param db - open DatabaseSync
 * @param ref - internal id or `UT-<seq>`
 * @returns the raw row or null
 */
export function findTaskRow(db: SqliteDatabase, ref: unknown): TaskRow | null {
  const raw = str(ref).trim()
  if (!raw) return null
  const code = /^UT-(\d+)$/i.exec(raw)
  if (code) {
    const row = db.prepare('SELECT * FROM big_task WHERE seq = ?').get(Number(code[1]))
    return (row as TaskRow | undefined) ?? null
  }
  const row = db.prepare('SELECT * FROM big_task WHERE id = ?').get(raw)
  return (row as TaskRow | undefined) ?? null
}

/** Public projection for one card reference. */
export function getTask(db: SqliteDatabase, ref: unknown): TaskView | null {
  return serializeTask(findTaskRow(db, ref))
}

/**
 * Create a card and its `task.created` event in one transaction.
 * @param db - open DatabaseSync
 * @param input - title plus optional objective/requirements/acceptance/stage/source/plan fields
 * @returns `{ok, task, cursor}` or `{ok:false, error}`
 */
export function createTask(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const title = str(input.title).trim()
  if (!title) return { ok: false, error: { code: 'INVALID_TITLE', message: 'title 不能为空' } }
  const stage: Stage = STAGES.includes(input.stage as Stage) ? (input.stage as Stage) : 'requirements'
  const source: Source = SOURCES.includes(input.source as Source) ? (input.source as Source) : 'manual'
  const id = `utk_${randomUUID()}`
  const at = nowMs(input.at)
  try {
    return withTransaction(db, () => {
      db.prepare(`INSERT INTO big_task
        (id, title, objective, requirements, acceptance, stage, source, plan_slug, plan_root, workspace, created_by, updated_by, revision, created_at, updated_at, done_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
        .run(id, title, str(input.objective), str(input.requirements), str(input.acceptance), stage, source,
          str(input.planSlug), str(input.planRoot), str(input.workspace), str(input.actor), str(input.actor), at, at,
          stage === 'done' ? at : null)
      const cursor = appendEvent(db, { taskId: id, kind: 'task.created', actor: str(input.actor), payload: { stage, source, title }, at })
      return { ok: true, task: serializeTask(findTaskRow(db, id)), cursor }
    })
  } catch (error) {
    const message = String(error && (error as Error).message)
    if (message.includes('UNIQUE constraint failed: big_task.plan_root')) {
      return { ok: false, error: { code: 'DUPLICATE_PLAN', message: '该计划目录已经建过卡' } }
    }
    return { ok: false, error: { code: 'DB_ERROR', message } }
  }
}

const PATCH_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['title', 'title'],
  ['objective', 'objective'],
  ['requirements', 'requirements'],
  ['acceptance', 'acceptance'],
  ['planSlug', 'plan_slug'],
  ['planRoot', 'plan_root'],
  ['workspace', 'workspace'],
]

/**
 * Optimistic update: a stale `expectedRevision` returns `CONFLICT` and changes no column.
 * @param db - open DatabaseSync
 * @param input - `{id, expectedRevision?, actor?, ...patch}`
 * @returns `{ok, task, cursor, changed}` or `{ok:false, error}`
 */
export function updateTask(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
  const expected = input.expectedRevision
  if (expected !== undefined && expected !== null && Number(expected) !== Number(row.revision)) {
    return { ok: false, error: { code: 'CONFLICT', message: 'revision 不匹配', current: Number(row.revision) } }
  }
  const patch: Record<string, string> = {}
  for (const [key, column] of PATCH_COLUMNS) {
    if (input[key] === undefined) continue
    const value = key === 'title' ? str(input[key]).trim() : str(input[key])
    if (key === 'title' && !value) return { ok: false, error: { code: 'INVALID_TITLE', message: 'title 不能为空' } }
    patch[column] = value
  }
  const changed = Object.keys(patch)
  if (changed.length === 0) return { ok: true, task: serializeTask(row), cursor: null, changed }
  return withTransaction(db, () => {
    const at = nowMs(input.at)
    const sets = changed.map(column => `${column} = ?`).join(', ')
    const info = db.prepare(`UPDATE big_task SET ${sets}, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?`)
      .run(...Object.values(patch), str(input.actor), at, row.id, Number(row.revision)) as RunInfo
    if (Number(info.changes) === 0) {
      const current = findTaskRow(db, row.id)
      return { ok: false, error: { code: 'CONFLICT', message: 'revision 不匹配', current: current ? Number(current.revision) : null } }
    }
    const cursor = appendEvent(db, { taskId: row.id, kind: 'task.updated', actor: str(input.actor), payload: { changed }, at })
    return { ok: true, task: serializeTask(findTaskRow(db, row.id)), cursor, changed }
  })
}

/**
 * Move one card between zones. The caller computes the gate result
 * (`src/zones.js`); a rejected gate still appends `stage.rejected` and never
 * touches `stage`.
 * @param db - open DatabaseSync
 * @param input - `{id, to, actor, gate, forced?, at?}`
 * @returns `{ok, task, cursor}` or `{ok:false, error, cursor}`
 */
export function moveStage(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
  const to = str(input.to).trim()
  if (!STAGES.includes(to as Stage)) return { ok: false, error: { code: 'INVALID_STAGE', message: `未知阶段 ${to}`, allowed: [...STAGES] } }
  const actor = str(input.actor)
  const gate = (input.gate && typeof input.gate === 'object' ? input.gate : { ok: true }) as Record<string, unknown>
  if (!gate.ok) {
    const at = nowMs(input.at)
    const cursor = appendEvent(db, {
      taskId: row.id,
      kind: 'stage.rejected',
      actor,
      payload: { from: row.stage, to, code: gate.code ?? 'GATE_REJECTED', missing: gate.missing ?? [] },
      at,
    })
    return { ok: false, error: { code: gate.code ?? 'GATE_REJECTED', message: '未通过分区准入', missing: gate.missing ?? [] }, cursor }
  }
  return withTransaction(db, () => {
    const at = nowMs(input.at)
    const info = db.prepare('UPDATE big_task SET stage = ?, done_at = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?')
      .run(to, to === 'done' ? at : null, actor, at, row.id, Number(row.revision)) as RunInfo
    if (Number(info.changes) === 0) {
      return { ok: false, error: { code: 'CONFLICT', message: 'revision 不匹配' } }
    }
    const cursor = appendEvent(db, {
      taskId: row.id,
      kind: 'stage.moved',
      actor,
      payload: {
        from: row.stage,
        to,
        forced: input.forced === true,
        ...(input.relaxed === true ? { relaxed: true } : {}),
        ...(Array.isArray(input.warnings) && input.warnings.length ? { warnings: input.warnings } : {}),
        ...(input.overridden === true ? { overridden: true, note: str(input.note) } : {}),
      },
      at,
    })
    return { ok: true, task: serializeTask(findTaskRow(db, row.id)), cursor }
  })
}

/**
 * Delete a card. Bindings and the plan cache cascade; audit events are kept.
 * @param db - open DatabaseSync
 * @param input - `{id, actor?, at?}`
 * @returns `{ok, cursor}` or `{ok:false, error}`
 */
export function deleteTask(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
  return withTransaction(db, () => {
    db.prepare('DELETE FROM big_task WHERE id = ?').run(row.id)
    const cursor = appendEvent(db, { taskId: row.id, kind: 'task.deleted', actor: str(input.actor), payload: { code: taskCode(row.seq), title: row.title }, at: nowMs(input.at) })
    return { ok: true, cursor }
  })
}

/** Public projection for a binding row. */
export function serializeBinding(row: BindingRow | null | undefined): BindingView | null {
  if (!row) return null
  return {
    id: row.id,
    taskId: row.task_id,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    boundBy: row.bound_by,
    boundAt: Number(row.bound_at),
  }
}

/**
 * Bind a session to a card. Re-binding the same pair is idempotent and appends no event.
 * @param db - open DatabaseSync
 * @param input - `{taskId, sessionId, sessionTitle?, boundBy?, at?}`
 * @returns `{ok, binding, existed, cursor}`
 */
export function addBinding(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const task = findTaskRow(db, input.taskId)
  if (!task) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
  const sessionId = str(input.sessionId).trim()
  if (!sessionId) return { ok: false, error: { code: 'INVALID_SESSION', message: 'sessionId 不能为空' } }
  const existing = db.prepare('SELECT * FROM binding WHERE task_id = ? AND session_id = ?').get(task.id, sessionId) as BindingRow | undefined
  if (existing) return { ok: true, existed: true, binding: serializeBinding(existing), cursor: null }
  const id = `ubd_${randomUUID()}`
  const at = nowMs(input.at)
  return withTransaction(db, () => {
    db.prepare('INSERT INTO binding (id, task_id, session_id, session_title, bound_by, bound_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, task.id, sessionId, str(input.sessionTitle), str(input.boundBy), at)
    const cursor = appendEvent(db, { taskId: task.id, kind: 'binding.added', actor: str(input.boundBy), payload: { sessionId, sessionTitle: str(input.sessionTitle) }, at })
    return { ok: true, existed: false, binding: serializeBinding(db.prepare('SELECT * FROM binding WHERE id = ?').get(id) as unknown as BindingRow | undefined), cursor }
  })
}

/**
 * Remove one binding.
 * @param db - open DatabaseSync
 * @param input - `{taskId, sessionId, actor?, at?}`
 * @returns `{ok, removed, cursor}`
 */
export function removeBinding(db: SqliteDatabase, input: Record<string, unknown> = {}): Record<string, unknown> {
  const task = findTaskRow(db, input.taskId)
  if (!task) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
  const sessionId = str(input.sessionId).trim()
  const existing = db.prepare('SELECT * FROM binding WHERE task_id = ? AND session_id = ?').get(task.id, sessionId) as BindingRow | undefined
  if (!existing) return { ok: true, removed: false, cursor: null }
  const at = nowMs(input.at)
  return withTransaction(db, () => {
    db.prepare('DELETE FROM binding WHERE id = ?').run(existing.id)
    const cursor = appendEvent(db, { taskId: task.id, kind: 'binding.removed', actor: str(input.actor), payload: { sessionId }, at })
    return { ok: true, removed: true, cursor }
  })
}

/** Bindings of one card. */
export function listBindings(db: SqliteDatabase, taskId: unknown): (BindingView | null)[] {
  const task = findTaskRow(db, taskId)
  if (!task) return []
  return db.prepare('SELECT * FROM binding WHERE task_id = ? ORDER BY bound_at ASC').all(task.id).map(row => serializeBinding(row as unknown as BindingRow))
}

/** All bindings, grouped by task id. */
export function bindingsByTask(db: SqliteDatabase): Map<string, (BindingView | null)[]> {
  const out = new Map<string, (BindingView | null)[]>()
  for (const raw of db.prepare('SELECT * FROM binding ORDER BY bound_at ASC').all()) {
    const row = raw as unknown as BindingRow
    const taskId = row.task_id
    if (!out.has(taskId)) out.set(taskId, [])
    const list = out.get(taskId)
    if (list) list.push(serializeBinding(row))
  }
  return out
}

/** Cards, oldest first, capped. */
export function listTasks(db: SqliteDatabase, input: Record<string, unknown> = {}): (TaskView | null)[] {
  const limit = Math.max(1, Math.min(Number(input.limit) || 500, 10_000))
  return db.prepare('SELECT * FROM big_task ORDER BY seq ASC LIMIT ?').all(limit).map(row => serializeTask(row as unknown as TaskRow))
}

/** Public projection for a `plan_cache` row. */
export function serializePlanCache(row: PlanCacheRow | null | undefined): PlanCacheView | null {
  if (!row) return null
  return {
    taskId: row.task_id,
    planSlug: row.plan_slug,
    tasksTotal: Number(row.tasks_total),
    tasksDone: Number(row.tasks_done),
    checklistTotal: Number(row.checklist_total),
    checklistDone: Number(row.checklist_done),
    phases: safeJson(row.phases) ?? [],
    currentPhase: row.current_phase,
    nextItems: safeJson(row.next_items) ?? [],
    planMtime: Number(row.plan_mtime),
    scannedAt: Number(row.scanned_at),
    ok: Number(row.tasks_total) > 0,
  }
}

/** Cached plan parse for one card. */
export function getPlanCache(db: SqliteDatabase, taskId: unknown): PlanCacheView | null {
  const task = findTaskRow(db, taskId)
  if (!task) return null
  return serializePlanCache(db.prepare('SELECT * FROM plan_cache WHERE task_id = ?').get(task.id) as PlanCacheRow | undefined)
}

/**
 * Upsert the parse cache for one card. `plan_cache` is only a cache: the file on
 * disk stays authoritative.
 * @param db - open DatabaseSync
 * @param input - parsed plan fields
 * @returns the stored cache projection
 */
export function upsertPlanCache(db: SqliteDatabase, input: Record<string, unknown> = {}): PlanCacheView | null {
  const task = findTaskRow(db, input.taskId)
  if (!task) return null
  db.prepare(`INSERT INTO plan_cache
    (task_id, plan_slug, tasks_total, tasks_done, checklist_total, checklist_done, phases, current_phase, next_items, plan_mtime, scanned_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(task_id) DO UPDATE SET
      plan_slug = excluded.plan_slug,
      tasks_total = excluded.tasks_total,
      tasks_done = excluded.tasks_done,
      checklist_total = excluded.checklist_total,
      checklist_done = excluded.checklist_done,
      phases = excluded.phases,
      current_phase = excluded.current_phase,
      next_items = excluded.next_items,
      plan_mtime = excluded.plan_mtime,
      scanned_at = excluded.scanned_at`)
    .run(task.id, str(input.planSlug), Number(input.tasksTotal) || 0, Number(input.tasksDone) || 0,
      Number(input.checklistTotal) || 0, Number(input.checklistDone) || 0,
      JSON.stringify(serializable(input.phases ?? [])), str(input.currentPhase),
      JSON.stringify(serializable(input.nextItems ?? [])), Number(input.planMtime) || 0,
      nowMs(input.scannedAt))
  return getPlanCache(db, task.id)
}
