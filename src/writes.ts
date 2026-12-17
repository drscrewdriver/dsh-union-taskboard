import fs from 'node:fs'
import path from 'node:path'
import {
  addBinding,
  appendEvent,
  createTask,
  findTaskRow,
  getPlanCache,
  listBindings,
  moveStage,
  removeBinding,
  serializeTask,
  updateTask,
} from './ledger.js'
import type { BindingLike, GateContext, GateResult, GateTask } from './zones.js'
import { checkGate, checkModelAuthority } from './zones.js'
import type { TaskRow, TaskView } from './ledger.js'

/**
 * Write orchestration: the one place where the zone gates meet the ledger.
 *
 * The gates stay pure (`src/zones.js`) and the ledger stays storage-only
 * (`src/ledger.js`); this module reads the facts a gate needs, makes the
 * decision, and then either moves the card or records the rejection. A rejected
 * transition never changes a column.
 */

/** Caller-supplied write input (the route and the tool layer share it). */
export type WriteInput = Record<string, unknown>

/** One failure branch of a write result. */
export interface WriteError {
  code: string
  message?: string
  missing?: unknown
  allowed?: unknown
  current?: number | null
}

/** Result of one write action; `ok:false` branches carry `error` and never throw. */
export interface WriteResult {
  ok: boolean
  task?: unknown
  cursor?: number | null
  changed?: string[]
  error?: WriteError
  gate?: GateResult
  resume?: ResumeResult | null
  binding?: unknown
  existed?: boolean
  removed?: boolean
}

/** What a parked → execution resume can honestly promise: a prompt, no delivery. */
export interface ResumeResult {
  ok: boolean
  sessionId: string | null
  sent: false
  prompt: string
  reason: string
  moved?: boolean
}

/** A plan card is only readable once `spec.md` exists next to `tasks.md`. */
export function hasSpecFile(planRoot: unknown): boolean {
  const root = String(planRoot ?? '').trim()
  if (!root) return false
  try {
    return fs.existsSync(path.join(root, 'spec.md'))
  } catch {
    return false
  }
}

/** The gate projection of a stored card row. */
export function cardProjection(row: TaskRow | null | undefined): GateTask | null {
  if (!row) return null
  return {
    stage: row.stage,
    source: row.source,
    objective: row.objective,
    requirements: row.requirements,
    acceptance: row.acceptance,
    planSlug: row.plan_slug,
    planRoot: row.plan_root,
  }
}

/**
 * Facts the gate table needs, read fresh from the ledger and the plan directory.
 * @param db - open DatabaseSync
 * @param row - `big_task` row
 * @param input - `{actor, force, confirm, anchors}` from the caller
 */
export function gateContext(db: Parameters<typeof getPlanCache>[0], row: TaskRow, input: WriteInput = {}): GateContext {
  return {
    actor: String(input.actor ?? 'model'),
    force: input.force === true,
    override: input.override === true,
    confirm: input.confirm as string | null | undefined,
    planCache: getPlanCache(db, row.id),
    bindings: listBindings(db, row.id) as unknown as BindingLike[],
    anchors: input.anchors && typeof input.anchors === 'object' ? input.anchors as Record<string, unknown> : {},
    hasSpec: hasSpecFile(row.plan_root),
  }
}

/**
 * Pure decision: gate + model authority for one transition. Never writes.
 * @returns `{ok, code, missing, forced?}`
 */
export function decideMove(db: Parameters<typeof getPlanCache>[0], row: TaskRow, input: WriteInput = {}): GateResult {
  const context = gateContext(db, row, input)
  const projection = cardProjection(row)
  const authority = checkModelAuthority(projection, input.to as string | null | undefined, context)
  if (!authority.ok) return authority
  return checkGate(projection, input.to as string | null | undefined, context)
}

/**
 * What a parked → execution move means for the session behind the card.
 *
 * There is no host API (yet) that lets this plugin push a prompt into a live
 * session, so the honest answer is `sent: false` plus the exact text a human can
 * paste into that session. Reporting `sent: true` without a delivery channel
 * would be a lie the UI could not detect.
 *
 * @returns `null` when the move is not a resume, else `{ok, sessionId, sent, prompt, reason}`
 */
export function buildResume(db: Parameters<typeof getPlanCache>[0], row: TaskRow, input: WriteInput = {}, moved: Record<string, unknown> = {}): ResumeResult | null {
  if (input.resume !== true) return null
  if (String(row.stage) !== 'parked') return null
  if (String(input.to) !== 'execution') return null
  const bindings = listBindings(db, row.id)
  if (bindings.length === 0) {
    return { ok: false, sent: false, sessionId: null, prompt: '', reason: 'NO_SESSION' }
  }
  const sessionId = String(bindings[0]?.sessionId || '')
  const title = String(row.title || '')
  const prompt = '继续这张看板卡：' + title + '（' + row.id + '）。先从 tasks.md 第一条未勾选开始。'
  try {
    appendEvent(db, { taskId: row.id, kind: 'task.resume', actor: String(input.actor ?? 'user'), payload: { sessionId, prompt }, at: input.at })
  } catch { /* the move already succeeded; a missing resume record must not undo it */ }
  return { ok: true, sessionId, sent: false, prompt, reason: 'NO_HOST_CHANNEL', moved: Boolean(moved && moved.ok) }
}

/**
 * Move one card. A rejected gate is recorded as an event and the card does not move.
 * @param db - open DatabaseSync
 * @param input - `{id, to, actor?, confirm?, force?, anchors?}`
 */
export function moveCard(db: Parameters<typeof getPlanCache>[0], input: WriteInput = {}): WriteResult {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '找不到卡 ' + String(input.id) } }
  const gate = decideMove(db, row, input)
  const result = moveStage(db, {
    id: row.id,
    to: input.to,
    actor: input.actor,
    gate,
    forced: gate.forced === true,
    overridden: gate.overridden === true,
    note: gate.note,
    relaxed: gate.relaxed === true,
    warnings: Array.isArray(gate.warnings) ? gate.warnings : [],
    at: input.at,
  })
  if (!result.ok) return { ...result, gate } as WriteResult
  return {
    ...result,
    resume: buildResume(db, row, input, result),
    gate: {
      ok: true,
      code: gate.code ?? 'OK',
      missing: [],
      warnings: Array.isArray(gate.warnings) ? gate.warnings : [],
      ...(gate.forced === true ? { forced: true } : {}),
      ...(gate.relaxed === true ? { relaxed: true } : {}),
      ...(gate.overridden === true ? { overridden: true, note: gate.note } : {}),
    },
  } as unknown as WriteResult
}

/**
 * Create a card. Model-created cards are always manual and always start in
 * `requirements`; only a human may open a card directly in a later zone.
 */
export function createCard(db: Parameters<typeof getPlanCache>[0], input: WriteInput = {}): WriteResult {
  const actor = String(input.actor ?? 'model')
  const requested = String(input.stage ?? 'requirements')
  const stage = actor === 'user' ? requested : 'requirements'
  return createTask(db, {
    title: input.title,
    objective: input.objective,
    requirements: input.requirements,
    acceptance: input.acceptance,
    stage,
    source: 'manual',
    workspace: input.workspace,
    actor,
    at: input.at,
  }) as unknown as WriteResult
}

/** Patch fields with optimistic concurrency; the stage stays untouched here. */
export function patchCard(db: Parameters<typeof getPlanCache>[0], input: WriteInput = {}): WriteResult {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '找不到卡 ' + String(input.id) } }
  const patch: Record<string, unknown> = { id: row.id, expectedRevision: input.expectedRevision, actor: input.actor, at: input.at }
  for (const key of ['title', 'objective', 'requirements', 'acceptance', 'planSlug', 'planRoot', 'workspace']) {
    if (input[key] !== undefined) patch[key] = input[key]
  }
  return updateTask(db, patch) as unknown as WriteResult
}

/** Bind a session to a card (idempotent). */
export function linkCard(db: Parameters<typeof getPlanCache>[0], input: WriteInput = {}): WriteResult {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '找不到卡 ' + String(input.id) } }
  return addBinding(db, {
    taskId: row.id,
    sessionId: input.sessionId,
    sessionTitle: input.sessionTitle,
    boundBy: input.actor,
    at: input.at,
  }) as unknown as WriteResult
}

/** Unbind a session from a card (idempotent). */
export function unlinkCard(db: Parameters<typeof getPlanCache>[0], input: WriteInput = {}): WriteResult {
  const row = findTaskRow(db, input.id)
  if (!row) return { ok: false, error: { code: 'NOT_FOUND', message: '找不到卡 ' + String(input.id) } }
  return removeBinding(db, { taskId: row.id, sessionId: input.sessionId, actor: input.actor, at: input.at }) as unknown as WriteResult
}

/** Public card projection with bindings and plan cache, for write responses. */
export function cardWithBindings(db: Parameters<typeof getPlanCache>[0], id: unknown): Record<string, unknown> | null {
  const row = findTaskRow(db, id)
  if (!row) return null
  return { ...(serializeTask(row) as TaskView), bindings: listBindings(db, row.id), plan: getPlanCache(db, row.id) }
}

/** Dispatch one write action. Shared by the HTTP route and the tool layer. */
export function applyWrite(db: Parameters<typeof getPlanCache>[0], action: unknown, input: WriteInput = {}): WriteResult {
  const verb = String(action ?? '')
  if (verb === 'create') return createCard(db, input)
  if (verb === 'update') return patchCard(db, input)
  if (verb === 'stage') return moveCard(db, input)
  if (verb === 'bind') return linkCard(db, input)
  if (verb === 'unbind') return unlinkCard(db, input)
  return {
    ok: false,
    error: {
      code: 'INVALID_ACTION',
      message: '未知动作 ' + verb,
      allowed: ['create', 'update', 'stage', 'bind', 'unbind'],
    },
  }
}
