import { classifySession } from './watch-states.js'

export { classifySession }


/**
 * In-board execution watch. It synchronises the sub-progress of bound sessions
 * into memory so the board can show activity badges. It never plans, never moves
 * a card and never writes the ledger: this module imports no storage layer at all
 * (`test/watch.test.mjs` asserts that at the source level).
 *
 * @param options - `{tasksProvider, anchorClient?, anchors?}`
 * @returns `{targets, setAnchors, sync, rows, size, dispose}`
 */
export function createExecutionWatch(options = {}) {
  const tasksProvider = typeof options.tasksProvider === 'function' ? options.tasksProvider : () => []
  let anchorClient = options.anchorClient || null
  const unsubscribes = new Map()
  let anchors = new Map()
  let rows = []
  if (options.anchors) setAnchors(options.anchors)

  /** Inclusion rule: execution zone AND at least one binding. */
  function targets() {
    const out = []
    for (const task of Array.isArray(tasksProvider()) ? tasksProvider() : []) {
      if (!task || task.stage !== 'execution') continue
      for (const binding of Array.isArray(task.bindings) ? task.bindings : []) {
        out.push({ taskId: task.id, sessionId: String(binding.sessionId ?? '') })
      }
    }
    return out
  }

  function setAnchors(next) {
    anchors = next instanceof Map ? new Map(next) : new Map(Object.entries(next || {}))
    return anchors.size
  }

  /**
   * Swap the anchor client at runtime. Old subscriptions are released first:
   * they were bound to the previous service instance and would go silent.
   * @param next - new client, or `null` to stop watching the anchor plane
   * @returns the client now in use
   */
  function setAnchorClient(next) {
    for (const off of unsubscribes.values()) {
      try { off() } catch { /* a broken subscription must not block the swap */ }
    }
    unsubscribes.clear()
    anchorClient = next || null
    return anchorClient
  }

  function number(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }

  function subscribe(list) {
    if (!anchorClient || anchorClient.mode !== 'service' || typeof anchorClient.subscribe !== 'function') return
    const wanted = new Set(list.map(entry => entry.sessionId))
    for (const sessionId of [...unsubscribes.keys()]) {
      if (wanted.has(sessionId)) continue
      unsubscribes.get(sessionId)()
      unsubscribes.delete(sessionId)
    }
    for (const sessionId of wanted) {
      if (unsubscribes.has(sessionId)) continue
      const off = anchorClient.subscribe(() => { sync() }, sessionId)
      if (typeof off === 'function') unsubscribes.set(sessionId, off)
    }
  }

  /**
   * Recompute the in-memory rows. Returns them; writes nothing.
   * @returns rows of `{taskId, sessionId, percent, done, total, inFlight, staleMin, etaMin, state}`
   */
  function sync() {
    const list = targets()
    subscribe(list)
    rows = list.map(target => {
      const anchor = anchors.get(target.sessionId) || null
      const summary = (anchor && anchor.board && anchor.board.summary) || {}
      const time = (anchor && anchor.time) || {}
      return {
        ...target,
        percent: number(summary.percent),
        done: number(summary.done),
        total: number(summary.total),
        inFlight: number(summary.inFlight),
        staleMin: number(time.staleMin),
        etaMin: time.etaMin === undefined || time.etaMin === null ? null : number(time.etaMin),
        state: classifySession(anchor),
      }
    })
    return rows
  }

  return {
    targets,
    setAnchors,
    setAnchorClient,
    sync,
    get rows() { return rows },
    get size() { return rows.length },
    get subscribed() { return unsubscribes.size },
    get mode() { return anchorClient ? anchorClient.mode : 'absent' },
    dispose() {
      for (const off of unsubscribes.values()) {
        try { off() } catch { /* a broken subscription must not block dispose */ }
      }
      unsubscribes.clear()
      rows = []
      anchors = new Map()
    },
  }
}
