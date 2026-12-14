import fs from 'node:fs'
import path from 'node:path'
import { appendEvent, findTaskRow, listTasks, serializeTask, withTransaction } from './ledger.js'
import type { SqliteDatabase } from './db.js'
import type { TaskView } from './ledger.js'

/** Where an aged-out plan directory is parked, per workspace. */
export const ARCHIVE_DIR = '.archive'
/** Where plan cards come from (`plan-scan` owns this path too). */
export const PLANS_REL = path.join('.agents', 'plans')

const DAY_MS = 86_400_000

/** Card projection slice the archive face reads. */
export interface ArchiveTask {
  id?: unknown
  code?: unknown
  stage?: unknown
  archivedAt?: unknown
  doneAt?: unknown
  planRoot?: unknown
  planSlug?: unknown
  workspace?: unknown
  archivedPath?: unknown
}

/** The fs slice archiving uses; tests inject a fake one. */
export interface ArchiveIo {
  existsSync: (file: string) => boolean
  mkdirSync: (dir: string, options: { recursive: true }) => unknown
  renameSync: (from: string, to: string) => void
}

/** Partial override of `ArchiveIo` for tests. */
export type ArchiveIoOverrides = Partial<ArchiveIo>

/** Result of one archive/restore. */
export interface ArchiveResult {
  ok: boolean
  id?: unknown
  moved?: boolean
  from?: string
  to?: string
  reason?: string
  error?: string
}

/** Options for `archiveCard` / `restoreCard`. */
export interface ArchiveCardOptions {
  db?: SqliteDatabase | null
  task?: ArchiveTask | null
  io?: ArchiveIoOverrides
  now?: unknown
}

/** Options for `archiveSweep`. */
export interface ArchiveSweepOptions {
  db?: SqliteDatabase | null
  windowDays?: unknown
  now?: unknown
  io?: ArchiveIoOverrides
}

/** Result of one sweep. */
export interface ArchiveSweepSummary {
  checked: number
  archived: { id?: unknown; code?: unknown; moved?: boolean; to?: string }[]
  skipped: { id?: unknown; code?: unknown; reason?: string }[]
  failed: { id?: unknown; code?: unknown; reason?: string; error?: string }[]
}

/**
 * Cards that should leave the done list: `done`, not archived yet, and older
 * than the window. Pure — the clock and the window are arguments so the
 * assertion is deterministic.
 *
 * @param tasks - card projections
 * @param windowDays - archive window in days; `<= 0` disables archiving
 * @param now - epoch ms
 * @returns the cards to archive
 */
export function archiveCandidates(tasks: readonly ArchiveTask[] | null | undefined, windowDays: unknown, now: number = Date.now()): ArchiveTask[] {
  const days = Number(windowDays) || 0
  if (!(days > 0)) return []
  return (Array.isArray(tasks) ? tasks : []).filter(task =>
    task
    && task.stage === 'done'
    && !Number(task.archivedAt || 0)
    && Number(task.doneAt || 0) > 0
    && now - Number(task.doneAt) > days * DAY_MS)
}

/** Directory a plan card owns on disk, or `''` when it has none. */
export function planDirOf(task: ArchiveTask | null | undefined): string {
  return String((task && task.planRoot) || '').trim()
}

/**
 * Move one card's plan directory into `<workspace>/.archive/<slug>` and record
 * it in the ledger. A card without a plan directory is archived flag-only, so
 * manual cards stop crowding the done list too.
 *
 * @param options - `{db, task, io?, now?}`
 * @returns `{ok, id, moved, from, to, reason}`
 */
export function archiveCard(options: ArchiveCardOptions = {}): ArchiveResult {
  const db = options.db
  const io: ArchiveIo = (options.io || fs) as ArchiveIo
  const now = Number(options.now) || Date.now()
  const task = options.task
  if (!db || !task) return { ok: false, reason: 'NO_TASK' }
  const from = planDirOf(task)
  const workspace = String(task.workspace || '').trim()
  const slug = String(task.planSlug || '').trim() || (from ? path.basename(from) : '')
  let moved = false
  let to = ''
  if (from && workspace && slug && io.existsSync(from)) {
    to = path.join(workspace, ARCHIVE_DIR, slug)
    if (io.existsSync(to)) return { ok: false, reason: 'TARGET_EXISTS', from, to }
    try {
      io.mkdirSync(path.dirname(to), { recursive: true })
      io.renameSync(from, to)
      moved = true
    } catch (error) {
      return { ok: false, reason: 'MOVE_FAILED', from, to, error: String(error && (error as Error).message) }
    }
  }
  try {
    withTransaction(db, () => {
      db.prepare(`UPDATE big_task SET archived_at = ?, archived_path = ?, plan_root = ?, revision = revision + 1, updated_at = ?
        WHERE id = ?`).run(now, to, moved ? to : (from ? from : ''), now, task.id)
      appendEvent(db, {
        taskId: task.id,
        kind: 'task.archived',
        actor: 'system',
        payload: { op: 'archive', moved, from, to, slug },
        at: now,
      })
    })
  } catch (error) {
    if (moved) {
      try { io.renameSync(to, from) } catch { /* the ledger is authoritative; a stuck dir is reported below */ }
    }
    return { ok: false, reason: 'DB_ERROR', error: String(error && (error as Error).message) }
  }
  return { ok: true, id: task.id, moved, from, to }
}

/**
 * Undo one archive: move the directory back under `.agents/plans/` and clear the
 * flag. Missing directories are tolerated (flag-only cards archive that way).
 *
 * @param options - `{db, task, io?, now?}`
 * @returns `{ok, id, moved, from, to, reason}`
 */
export function restoreCard(options: ArchiveCardOptions = {}): ArchiveResult {
  const db = options.db
  const io: ArchiveIo = (options.io || fs) as ArchiveIo
  const now = Number(options.now) || Date.now()
  const task = options.task
  if (!db || !task) return { ok: false, reason: 'NO_TASK' }
  const archivedPath = String(task.archivedPath || '').trim()
  const workspace = String(task.workspace || '').trim()
  const slug = String(task.planSlug || '').trim() || (archivedPath ? path.basename(archivedPath) : '')
  let moved = false
  let to = ''
  if (archivedPath && workspace && slug && io.existsSync(archivedPath)) {
    to = path.join(workspace, PLANS_REL, slug)
    if (io.existsSync(to)) return { ok: false, reason: 'TARGET_EXISTS', from: archivedPath, to }
    try {
      io.mkdirSync(path.dirname(to), { recursive: true })
      io.renameSync(archivedPath, to)
      moved = true
    } catch (error) {
      return { ok: false, reason: 'MOVE_FAILED', from: archivedPath, to, error: String(error && (error as Error).message) }
    }
  }
  try {
    withTransaction(db, () => {
      db.prepare('UPDATE big_task SET archived_at = NULL, archived_path = ?, plan_root = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
        .run('', moved ? to : (task.planRoot || ''), now, task.id)
      appendEvent(db, {
        taskId: task.id,
        kind: 'task.archived',
        actor: 'user',
        payload: { op: 'restore', moved, from: archivedPath, to },
        at: now,
      })
    })
  } catch (error) {
    if (moved) {
      try { io.renameSync(to, archivedPath) } catch { /* reported below */ }
    }
    return { ok: false, reason: 'DB_ERROR', error: String(error && (error as Error).message) }
  }
  return { ok: true, id: task.id, moved, from: archivedPath, to }
}

/**
 * Archive every aged-out done card. Best effort per card: one failure must not
 * stop the sweep, and every failure is reported instead of swallowed.
 *
 * @param options - `{db, windowDays, now?, io?}`
 * @returns `{checked, archived[], skipped[], failed[]}`
 */
export function archiveSweep(options: ArchiveSweepOptions = {}): ArchiveSweepSummary {
  const db = options.db
  const now = Number(options.now) || Date.now()
  const summary: ArchiveSweepSummary = { checked: 0, archived: [], skipped: [], failed: [] }
  if (!db) return summary
  const tasks = listTasks(db, { limit: 10_000 })
  const candidates = archiveCandidates(tasks as unknown as ArchiveTask[], options.windowDays, now)
  summary.checked = candidates.length
  for (const task of candidates) {
    const result = archiveCard({ db, task, io: options.io, now })
    if (result.ok) summary.archived.push({ id: task.id, code: task.code, moved: result.moved, to: result.to })
    else if (result.reason === 'TARGET_EXISTS') summary.skipped.push({ id: task.id, code: task.code, reason: result.reason })
    else summary.failed.push({ id: task.id, code: task.code, reason: result.reason, error: result.error })
  }
  return summary
}

/** Reload one card after an archive/restore, or `null`. */
export function reloadTask(db: SqliteDatabase, id: unknown): TaskView | null {
  const row = findTaskRow(db, id)
  return row ? serializeTask(row) : null
}
