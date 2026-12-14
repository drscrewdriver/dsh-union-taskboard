/**
 * Read-only view of "sessions waiting for a human answer".
 *
 * The data is the same projection the sidebar's amber marker uses: the host's
 * `userQuestions` session projection, whose state is
 * `{questions: {active: [{callId, state, questions: [{question, header}]}], settled: []}}`.
 * `state === 'open'` means the question is armed right now; `'continued'` means it
 * timed out but can still be answered. `settled` is ignored entirely.
 *
 * Cost is bounded on purpose: only the session ids the board already shows are
 * read, and each session's answer is cached for `TTL_MS`. Nothing here throws —
 * a missing service degrades to `mode: 'absent'`, a broken single session only
 * drops its own row.
 */

/** How long one session's ask reading stays usable. */
export const ASK_TTL_MS = 1500

/** Which active bucket the row came from. */
export type AskKind = 'open' | 'continued'

/** One lane row field produced from a projection value. */
export interface AskRow {
  kind: AskKind
  count: number
  question: string
  header: string
  callId: string
}

/** One per-session row in the lane. */
export type AskRecord = AskRow & { sessionId: string; at: number }

/** Cached reading for one session id. */
export interface AskCacheEntry {
  at: number
  row: AskRow | null
}

/** The `userQuestions` entry slice this module reads. */
export interface AskEntry {
  state?: unknown
  callId?: unknown
  question?: unknown
  text?: unknown
  header?: unknown
  questions?: unknown
}

/** What `readAsks` reports about the plane it actually used. */
export interface ReadAsksResult {
  ok: boolean
  mode: 'service' | 'absent' | 'error'
  source: 'projections' | 'absent'
  rows: AskRecord[]
}

/** The host context slice `readAsks` soft-reads. */
export interface AskContext {
  reflect?: { get?: (name: string) => unknown } | null
  get?: (name: string) => unknown
}

/** Options for `collectAsks`. */
export interface CollectAsksOptions {
  agents?: { get?: (sessionId: string) => unknown } | null
  projections?: { snapshot?: (session: unknown, views: readonly string[]) => { values?: unknown } | null } | null
  sessionIds?: readonly unknown[] | null
  now?: unknown
  cache?: Map<string, AskCacheEntry> | null
}

/** The question text of one active entry, with a stable fallback order. */
function questionOf(entry: unknown): { question: string; header: string } {
  const box = (entry && typeof entry === 'object' ? entry : {}) as AskEntry
  const first = Array.isArray(box.questions) ? box.questions[0] : null
  const source = (first && typeof first === 'object' ? first : entry) as AskEntry | null | undefined
  return {
    question: String((source && (source.question || source.text)) || ''),
    header: String((source && source.header) || ''),
  }
}

/** open wins over continued; settled and unknown states are dropped. */
function pickActive(active: readonly unknown[]): { kind: AskKind; list: unknown[] } | null {
  const open: unknown[] = []
  const continued: unknown[] = []
  for (const entry of active) {
    if (!entry || typeof entry !== 'object') continue
    const state = (entry as AskEntry).state
    if (state === 'open') open.push(entry)
    else if (state === 'continued') continued.push(entry)
  }
  if (open.length > 0) return { kind: 'open', list: open }
  if (continued.length > 0) return { kind: 'continued', list: continued }
  return null
}

/**
 * One `userQuestions` projection value → one lane row field, or `null`.
 * Pure: no I/O, no clock.
 *
 * @param values - projection values (`{userQuestions: {...}}` or the projection itself)
 * @returns `{kind, count, question, header, callId}` or `null`
 */
export function askRow(values: unknown): AskRow | null {
  const box = values && typeof values === 'object'
    ? ((values as { userQuestions?: unknown }).userQuestions || values)
    : null
  const holder = ((box && (box as { questions?: unknown }).questions) || box || {}) as { active?: unknown }
  const active = Array.isArray(holder.active) ? holder.active : []
  const picked = pickActive(active)
  if (!picked) return null
  const entry = picked.list[0] as AskEntry
  const text = questionOf(entry)
  const count = picked.list.reduce((sum: number, item) => {
    const list = Array.isArray((item as AskEntry | null | undefined)?.questions) ? (item as AskEntry).questions as unknown[] : []
    return sum + Math.max(1, list.length)
  }, 0)
  return {
    kind: picked.kind,
    count,
    question: text.question || text.header || String(entry.callId || ''),
    header: text.header,
    callId: String(entry.callId || ''),
  }
}

/**
 * Read asks for the candidate sessions only.
 *
 * @param options - `{agents, projections, sessionIds, now?, cache?}`
 * @returns `[{sessionId, kind, count, question, header, callId, at}]`
 */
export function collectAsks(options: CollectAsksOptions = {}): AskRecord[] {
  const agents = options.agents
  const projections = options.projections
  const now = Number(options.now) || Date.now()
  const cache = options.cache instanceof Map ? options.cache : new Map<string, AskCacheEntry>()
  const ids: readonly unknown[] = Array.isArray(options.sessionIds) ? options.sessionIds : []
  const rows: AskRecord[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const sessionId = String(raw || '')
    if (!sessionId || seen.has(sessionId)) continue
    seen.add(sessionId)
    let cached = cache.get(sessionId)
    if (!cached || now - cached.at >= ASK_TTL_MS) {
      let row: AskRow | null = null
      try {
        const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) as { session?: unknown } | null : null
        const session = agent && agent.session
        /* `snapshot()` is the modern read; `stateOf()` is deprecated on the host. */
        if (session && projections && typeof projections.snapshot === 'function') {
          const snapshot = projections.snapshot(session, ['userQuestions'])
          row = askRow(snapshot && snapshot.values)
        }
      } catch {
        // One broken session must not lose the rest of the lane.
        row = null
      }
      cached = { at: now, row }
      cache.set(sessionId, cached)
    }
    if (cached.row) rows.push({ sessionId, ...cached.row, at: cached.at })
  }
  /* Drop cached answers for sessions the board no longer shows, so a long-lived
     host does not accumulate one entry per session it ever displayed. */
  for (const key of [...cache.keys()]) if (!seen.has(key)) cache.delete(key)
  return rows
}

/**
 * Soft-read the ask plane. Never throws; `mode`/`source` report what was actually
 * used instead of pretending "not tried" is "absent".
 *
 * @param ctx - plugin context (services are soft-read on purpose)
 * @param now - clock
 * @param sessionIds - candidate sessions (the rows the board already renders)
 * @param cache - `Map` shared across calls, for the TTL
 * @returns `{ok, mode, source, rows}`
 */
export function readAsks(ctx: AskContext | null | undefined, now: number = Date.now(), sessionIds: readonly unknown[] = [], cache: Map<string, AskCacheEntry> | null = null): ReadAsksResult {
  const get = (serviceName: string): unknown => {
    try {
      if (!ctx) return undefined
      if (typeof ctx.reflect === 'object' && ctx.reflect && typeof ctx.reflect.get === 'function') {
        const found = ctx.reflect.get(serviceName)
        if (found !== undefined) return found
      }
      if (typeof ctx.get === 'function') return ctx.get(serviceName)
      return undefined
    } catch {
      return undefined
    }
  }
  const agents = get('agents') as CollectAsksOptions['agents']
  const projections = get('sessionProjections') as CollectAsksOptions['projections']
  if (!agents || !projections) return { ok: false, mode: 'absent', source: 'absent', rows: [] }
  try {
    const rows = collectAsks({ agents, projections, sessionIds, now, cache: cache || new Map() })
    return { ok: true, mode: 'service', source: 'projections', rows }
  } catch {
    return { ok: false, mode: 'error', source: 'projections', rows: [] }
  }
}
