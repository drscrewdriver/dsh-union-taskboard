import { bindingsByTask, getPlanCache, listTasks, maxCursor, readEvents } from './ledger.js'
import { STAGES } from './schema.js'

function countByStage(tasks) {
  const counts = Object.fromEntries(STAGES.map(stage => [stage, 0]))
  for (const task of tasks) counts[task.stage] = (counts[task.stage] ?? 0) + 1
  return counts
}

/**
 * Project one card for the board. Plan progress comes from `plan_cache`; session
 * sub-progress is filled in by the execution-sync layer (0.3.0+) and stays empty
 * while no binding exists.
 * @param db - open DatabaseSync
 * @param task - card projection
 * @param bindings - bindings of that card
 * @returns card view
 */
export function buildCard(db, task, bindings) {
  const plan = getPlanCache(db, task.id)
  return {
    ...task,
    plan,
    bindings,
    sessions: [],
    sessionPercent: null,
    worstStaleMin: null,
    anchorAbsent: null,
  }
}

/**
 * In-memory view of the whole board. `viewRev` bumps on every ledger write and
 * on every anchor notification; it is the only ordering signal SSE clients need.
 * @param options - `{db, configReader, now?}`
 * @returns live view API
 */
export function createLiveView(options = {}) {
  const db = options.db
  const configReader = options.configReader
  const now = options.now || Date.now
  let viewRev = 1

  function config() {
    return configReader ? configReader.get() : { maxCards: 500 }
  }

  /** Full card list plus counters. */
  function snapshot() {
    const cfg = config()
    const tasks = listTasks(db, { limit: cfg.maxCards })
    const bindingMap = bindingsByTask(db)
    const cards = tasks.map(task => buildCard(db, task, bindingMap.get(task.id) ?? []))
    return {
      viewRev,
      cursor: maxCursor(db),
      tasks: cards,
      counts: countByStage(cards),
      generatedAt: now(),
    }
  }

  /** Increment the view revision (after a ledger write or an anchor change). */
  function bump() {
    viewRev += 1
    return viewRev
  }

  /**
   * State payload shared by `/state`, `/stream` and the `_watch` tool.
   * @param params - `{cursor?, limit?, capability?}`
   * @returns state payload
   */
  function state(params = {}) {
    const cfg = config()
    const snapshotValue = snapshot()
    const cursor = Math.max(0, Number(params.cursor) || 0)
    const events = params.includeEvents === false
      ? []
      : readEvents(db, { since: cursor, limit: params.limit ?? 200 })
    return {
      ok: true,
      viewRev: snapshotValue.viewRev,
      cursor: snapshotValue.cursor,
      tasks: snapshotValue.tasks,
      counts: snapshotValue.counts,
      events,
      generatedAt: snapshotValue.generatedAt,
      capability: params.capability ?? null,
      limits: { maxCards: cfg.maxCards, streamThrottleMs: cfg.streamThrottleMs },
    }
  }

  return {
    get viewRev() { return viewRev },
    config,
    snapshot,
    bump,
    state,
  }
}
