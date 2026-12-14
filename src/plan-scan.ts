import fs from 'node:fs'
import path from 'node:path'
import { parseChecklist, parseSpecTitle, parseTasks } from './plan-parse.js'
import { appendEvent, createTask, findTaskRow, getPlanCache, upsertPlanCache } from './ledger.js'
import type { SqliteDatabase } from './db.js'
import type { PlanCacheView, TaskRow, TaskView } from './ledger.js'

/** The fs slice this module calls; tests inject a fake one. */
export interface PlanIo {
  readdirSync: (dir: string, options: { withFileTypes: true }) => readonly (string | { name: string; isDirectory: () => boolean })[]
  statSync: (file: string) => { mtimeMs?: number | string }
  existsSync: (file: string) => boolean
  readFileSync: (file: string, encoding: 'utf8') => string
}

/** Partial override of `PlanIo` for tests. */
export type PlanIoOverrides = Partial<PlanIo>

/** One discovered plan directory. */
export interface PlanDescriptor {
  slug: string
  root: string
  workspace: string
  tasksPath: string
  tasksMtime: number
  hasSpec: boolean
  hasChecklist: boolean
}

/** Result of refreshing one card's plan cache. */
export interface RefreshResult {
  ok: boolean
  cached: boolean
  parsed: boolean
  cache: PlanCacheView | null
  reason?: string
}

/** One failed import entry. */
export interface ImportFailure {
  workspace?: unknown
  slug?: string
  code?: string
  message?: string
}

/** Result of importing every discovered plan. */
export interface ImportSummary {
  created: unknown[]
  refreshed: { taskId: unknown; slug: string }[]
  failed: ImportFailure[]
  plans: PlanDescriptor[]
}

/** The `createTask` outcome slice `importPlans` reads. */
interface CreateOutcome {
  ok: boolean
  task?: TaskView | null
  error?: { code?: string; message?: string }
  cursor?: number
}

function defaultIo(overrides: PlanIoOverrides = {}): PlanIo {
  return {
    readdirSync: fs.readdirSync as PlanIo['readdirSync'],
    statSync: fs.statSync,
    existsSync: fs.existsSync,
    readFileSync: fs.readFileSync as PlanIo['readFileSync'],
    ...overrides,
  }
}

/**
 * Discover plan directories under `<workspace>/.agents/plans/`. Only directories
 * that actually contain `tasks.md` are plans; matching is by exact slug.
 * @param workspace - absolute workspace root
 * @param overrides - injectable fs operations for tests
 * @returns plan descriptors sorted by slug
 */
export function scanPlans(workspace: unknown, overrides: PlanIoOverrides = {}): PlanDescriptor[] {
  if (!workspace) return []
  const io = defaultIo(overrides)
  const plansRoot = path.join(String(workspace), '.agents', 'plans')
  let entries: readonly (string | { name: string; isDirectory: () => boolean })[]
  try {
    entries = io.readdirSync(plansRoot, { withFileTypes: true })
  } catch (error) {
    if (error && (error as { code?: string }).code === 'ENOENT') return []
    throw error
  }
  const plans: PlanDescriptor[] = []
  for (const entry of entries) {
    const slug = typeof entry === 'string' ? entry : entry.name
    const isDirectory = typeof entry === 'string' ? true : entry.isDirectory()
    if (!isDirectory) continue
    const root = path.join(plansRoot, slug)
    const tasksPath = path.join(root, 'tasks.md')
    if (!io.existsSync(tasksPath)) continue
    const stat = io.statSync(tasksPath)
    plans.push({
      slug,
      root,
      workspace: String(workspace),
      tasksPath,
      tasksMtime: Math.floor(Number(stat.mtimeMs) || 0),
      hasSpec: io.existsSync(path.join(root, 'spec.md')),
      hasChecklist: io.existsSync(path.join(root, 'checklist.md')),
    })
  }
  plans.sort((a, b) => a.slug.localeCompare(b.slug))
  return plans
}

/** Options for `refreshPlanCache` / `importPlans`. */
export interface RefreshOptions {
  io?: PlanIoOverrides
  now?: number
}

/**
 * Refresh one card's `plan_cache`. Unchanged `mtime` returns the cached parse
 * without reading the file again.
 * @param db - open DatabaseSync
 * @param task - card projection or row reference
 * @param options - `{io?, now?}`
 * @returns `{ok, cached, parsed, cache, reason?}`
 */
export function refreshPlanCache(db: SqliteDatabase, task: unknown, options: RefreshOptions = {}): RefreshResult {
  const candidate = task && (task as { id?: unknown }).id && (task as { planRoot?: unknown }).planRoot !== undefined
    ? (task as unknown as TaskRow)
    : null
  const row = typeof task === 'string' ? findTaskRow(db, task) : candidate ?? findTaskRow(db, (task as { id?: unknown } | null | undefined)?.id)
  if (!row) return { ok: false, cached: false, parsed: false, reason: 'NOT_FOUND', cache: null }
  const root = String(row.plan_root ?? '').trim()
  if (!root) return { ok: false, cached: false, parsed: false, reason: 'NO_PLAN_ROOT', cache: null }
  const io = defaultIo(options.io)
  const tasksPath = path.join(root, 'tasks.md')
  let stat
  try {
    stat = io.statSync(tasksPath)
  } catch (error) {
    if (error && (error as { code?: string }).code === 'ENOENT') return { ok: false, cached: false, parsed: false, reason: 'TASKS_MISSING', cache: getPlanCache(db, row.id) }
    throw error
  }
  const mtime = Math.floor(Number(stat.mtimeMs) || 0)
  const cached = getPlanCache(db, row.id)
  if (cached && cached.planMtime === mtime && cached.planSlug === String(row.plan_slug ?? '')) {
    return { ok: true, cached: true, parsed: false, cache: cached }
  }
  const tasksText = io.readFileSync(tasksPath, 'utf8')
  const parsedTasks = parseTasks(tasksText)
  let checklist = { mustPass: { total: 0, done: 0 }, shouldPass: { total: 0, done: 0 } }
  const checklistPath = path.join(root, 'checklist.md')
  if (io.existsSync(checklistPath)) {
    checklist = parseChecklist(io.readFileSync(checklistPath, 'utf8'))
  }
  const cache = upsertPlanCache(db, {
    taskId: row.id,
    planSlug: String(row.plan_slug ?? ''),
    tasksTotal: parsedTasks.total,
    tasksDone: parsedTasks.done,
    checklistTotal: checklist.mustPass.total,
    checklistDone: checklist.mustPass.done,
    phases: parsedTasks.phases,
    currentPhase: parsedTasks.currentPhase,
    nextItems: parsedTasks.nextItems,
    planMtime: mtime,
    scannedAt: options.now ?? Date.now(),
  })
  appendEvent(db, {
    taskId: row.id,
    kind: 'plan.scanned',
    actor: 'scan',
    payload: { tasksTotal: parsedTasks.total, tasksDone: parsedTasks.done, planMtime: mtime },
    at: options.now ?? Date.now(),
  })
  return { ok: true, cached: false, parsed: true, cache }
}

/** Options for `importPlans`. */
export interface ImportOptions extends RefreshOptions {
  workspaces?: readonly unknown[] | null
  actor?: string
}

/**
 * Import every discovered plan as a card in the plan zone and refresh its cache.
 * Idempotent: an existing `plan_root` is refreshed, never duplicated.
 * @param db - open DatabaseSync
 * @param options - `{workspaces, io?, now?, actor?}`
 * @returns `{created, refreshed, failed, plans}`
 */
export function importPlans(db: SqliteDatabase, options: ImportOptions = {}): ImportSummary {
  const io = defaultIo(options.io)
  const workspaces: readonly unknown[] = Array.isArray(options.workspaces) ? options.workspaces.filter(Boolean) : []
  const summary: ImportSummary = { created: [], refreshed: [], failed: [], plans: [] }
  for (const workspace of workspaces) {
    let plans: PlanDescriptor[] = []
    try {
      plans = scanPlans(workspace as string, options.io)
    } catch (error) {
      summary.failed.push({ workspace, code: 'SCAN_FAILED', message: String(error && (error as Error).message) })
      continue
    }
    for (const plan of plans) {
      summary.plans.push(plan)
      const existing = db.prepare('SELECT * FROM big_task WHERE plan_root = ?').get(plan.root)
      if (!existing) {
        let title = plan.slug
        if (plan.hasSpec) {
          try {
            const parsed = parseSpecTitle(io.readFileSync(path.join(plan.root, 'spec.md'), 'utf8'))
            if (parsed) title = parsed
          } catch (error) {
            if (!error || (error as { code?: string }).code !== 'ENOENT') throw error
          }
        }
        const created = createTask(db, {
          title,
          stage: 'plan',
          source: 'plan',
          planSlug: plan.slug,
          planRoot: plan.root,
          workspace: plan.workspace,
          actor: options.actor ?? 'scan',
          at: options.now,
          objective: '',
        }) as unknown as CreateOutcome
        if (!created.ok) {
          summary.failed.push({ workspace, slug: plan.slug, code: created.error?.code, message: created.error?.message })
          continue
        }
        summary.created.push(created.task)
        const refreshed = refreshPlanCache(db, created.task?.id, { io: options.io, now: options.now })
        if (!refreshed.ok) summary.failed.push({ workspace, slug: plan.slug, code: refreshed.reason })
        continue
      }
      const refreshed = refreshPlanCache(db, existing.id, { io: options.io, now: options.now })
      if (!refreshed.ok) summary.failed.push({ workspace, slug: plan.slug, code: refreshed.reason })
      else if (refreshed.parsed) summary.refreshed.push({ taskId: existing.id, slug: plan.slug })
    }
  }
  return summary
}
