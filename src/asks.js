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

/** The question text of one active entry, with a stable fallback order. */
function questionOf(entry) {
  const first = Array.isArray(entry && entry.questions) ? entry.questions[0] : null
  const source = first && typeof first === 'object' ? first : entry
  return {
    question: String((source && (source.question || source.text)) || ''),
    header: String((source && source.header) || ''),
  }
}

/** open wins over continued; settled and unknown states are dropped. */
function pickActive(active) {
  const open = []
  const continued = []
  for (const entry of active) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.state === 'open') open.push(entry)
    else if (entry.state === 'continued') continued.push(entry)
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
export function askRow(values) {
  const box = values && typeof values === 'object' ? (values.userQuestions || values) : null
  const holder = (box && box.questions) || box || {}
  const active = Array.isArray(holder.active) ? holder.active : []
  const picked = pickActive(active)
  if (!picked) return null
  const entry = picked.list[0]
  const text = questionOf(entry)
  const count = picked.list.reduce((sum, item) => {
    const list = Array.isArray(item && item.questions) ? item.questions : []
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
export function collectAsks(options = {}) {
  const agents = options.agents
  const projections = options.projections
  const now = Number(options.now) || Date.now()
  const cache = options.cache instanceof Map ? options.cache : new Map()
  const ids = Array.isArray(options.sessionIds) ? options.sessionIds : []
  const rows = []
  const seen = new Set()
  for (const raw of ids) {
    const sessionId = String(raw || '')
    if (!sessionId || seen.has(sessionId)) continue
    seen.add(sessionId)
    let cached = cache.get(sessionId)
    if (!cached || now - cached.at >= ASK_TTL_MS) {
      let row = null
      try {
        const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : null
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
export function readAsks(ctx, now = Date.now(), sessionIds = [], cache = null) {
  const get = (serviceName) => {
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
  const agents = get('agents')
  const projections = get('sessionProjections')
  if (!agents || !projections) return { ok: false, mode: 'absent', source: 'absent', rows: [] }
  try {
    const rows = collectAsks({ agents, projections, sessionIds, now, cache: cache || new Map() })
    return { ok: true, mode: 'service', source: 'projections', rows }
  } catch {
    return { ok: false, mode: 'error', source: 'projections', rows: [] }
  }
}
