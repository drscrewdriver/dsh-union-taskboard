import { classifySession } from './watch-states.js'
import type { SessionState } from './watch-states.js'

/** The wider anchor slice the watch projects (activity + ETA fields). */
export interface WatchAnchorSummary {
  percent?: number | string | null
  done?: number | string | null
  total?: number | string | null
  inFlight?: number | string | null
}

/** One progress-union anchor, as far as the watch reads it. */
export interface WatchAnchor {
  board?: { summary?: WatchAnchorSummary | null } | null
  time?: { staleMin?: number | string | null; etaMin?: number | string | null } | null
}

export { classifySession }

/** The binding slice the watch reads from a card projection. */
export interface WatchTaskBinding {
  sessionId?: string | null
}

/** The card slice the watch reads; tasks come from the live view snapshot. */
export interface WatchTask {
  id?: string | null
  stage?: string | null
  bindings?: readonly WatchTaskBinding[] | null
}

/** The anchor-client slice the watch touches. */
export interface WatchAnchorClient {
  mode?: string
  subscribe?: (handler: () => void, sessionId: string) => unknown
}

/** Anchors keyed by session id, as a Map or a plain object. */
export type WatchAnchorMap = ReadonlyMap<string, WatchAnchor> | Record<string, WatchAnchor>

export interface ExecutionWatchOptions {
  tasksProvider?: () => readonly WatchTask[]
  anchorClient?: WatchAnchorClient | null
  anchors?: WatchAnchorMap | null
}

/** One watched binding: which card and which session. */
export interface WatchTarget {
  taskId?: string | null
  sessionId: string
}

/** One in-memory row; nothing here is persisted. */
export interface WatchRow extends WatchTarget {
  percent: number
  done: number
  total: number
  inFlight: number
  staleMin: number
  etaMin: number | null
  state: SessionState
}

export interface ExecutionWatch {
  targets(): WatchTarget[]
  setAnchors(next: WatchAnchorMap | null | undefined): number
  setAnchorClient(next: WatchAnchorClient | null | undefined): WatchAnchorClient | null
  sync(): WatchRow[]
  readonly rows: WatchRow[]
  readonly size: number
  readonly subscribed: number
  readonly mode: string
  dispose(): void
}

/**
 * In-board execution watch. It synchronises the sub-progress of bound sessions
 * into memory so the board can show activity badges. It never plans, never moves
 * a card and never writes the ledger: this module imports no storage layer at all
 * (`test/watch.test.mjs` asserts that at the source level).
 *
 * @param options - `{tasksProvider, anchorClient?, anchors?}`
 * @returns `{targets, setAnchors, sync, rows, size, dispose}`
 */
export function createExecutionWatch(options: ExecutionWatchOptions = {}): ExecutionWatch {
  const tasksProvider = typeof options.tasksProvider === 'function' ? options.tasksProvider : () => []
  let anchorClient: WatchAnchorClient | null = options.anchorClient || null
  const unsubscribes = new Map<string, () => void>()
  let anchors = new Map<string, WatchAnchor>()
  let rows: WatchRow[] = []
  if (options.anchors) setAnchors(options.anchors)

  /** Inclusion rule: execution zone AND at least one binding. */
  function targets(): WatchTarget[] {
    const out: WatchTarget[] = []
    for (const task of Array.isArray(tasksProvider()) ? tasksProvider() : []) {
      if (!task || task.stage !== 'execution') continue
      for (const binding of Array.isArray(task.bindings) ? task.bindings : []) {
        out.push({ taskId: task.id, sessionId: String(binding.sessionId ?? '') })
      }
    }
    return out
  }

  function setAnchors(next: WatchAnchorMap | null | undefined): number {
    anchors = next instanceof Map ? new Map(next) : new Map(Object.entries(next || {})) as Map<string, WatchAnchor>
    return anchors.size
  }

  /**
   * Swap the anchor client at runtime. Old subscriptions are released first:
   * they were bound to the previous service instance and would go silent.
   * @param next - new client, or `null` to stop watching the anchor plane
   * @returns the client now in use
   */
  function setAnchorClient(next: WatchAnchorClient | null | undefined): WatchAnchorClient | null {
    for (const off of unsubscribes.values()) {
      try { off() } catch { /* a broken subscription must not block the swap */ }
    }
    unsubscribes.clear()
    anchorClient = next || null
    return anchorClient
  }

  function number(value: unknown): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }

  function subscribe(list: readonly WatchTarget[]): void {
    if (!anchorClient || anchorClient.mode !== 'service' || typeof anchorClient.subscribe !== 'function') return
    const wanted = new Set(list.map(entry => entry.sessionId))
    for (const sessionId of [...unsubscribes.keys()]) {
      if (wanted.has(sessionId)) continue
      const off = unsubscribes.get(sessionId)
      if (off) off()
      unsubscribes.delete(sessionId)
    }
    for (const sessionId of wanted) {
      if (unsubscribes.has(sessionId)) continue
      const off = anchorClient.subscribe(() => { sync() }, sessionId)
      if (typeof off === 'function') unsubscribes.set(sessionId, off as () => void)
    }
  }

  /**
   * Recompute the in-memory rows. Returns them; writes nothing.
   * @returns rows of `{taskId, sessionId, percent, done, total, inFlight, staleMin, etaMin, state}`
   */
  function sync(): WatchRow[] {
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
    get mode() { return anchorClient ? anchorClient.mode ?? 'absent' : 'absent' },
    dispose(): void {
      for (const off of unsubscribes.values()) {
        try { off() } catch { /* a broken subscription must not block dispose */ }
      }
      unsubscribes.clear()
      rows = []
      anchors = new Map()
    },
  }
}
