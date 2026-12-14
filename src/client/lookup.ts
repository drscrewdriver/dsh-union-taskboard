/**
 * Pure lookups shared by the board components: plan progress, sort order,
 * scroll-rail geometry and the small text formatters the lanes render.
 * Extracted verbatim from the pre-migration `client.js`; the parity suite
 * (`test/client-lookup.test.mjs`) compares every export against `client.js#__test`,
 * so neither side can drift while the legacy entry is still the shipped one.
 */
export interface PlanLike {
  ok?: boolean
  tasksTotal?: number | string | null
  tasksDone?: number | string | null
  checklistTotal?: number | string | null
  checklistDone?: number | string | null
}

export interface SortState {
  mode: string
  dir: string
}

export interface Progress {
  total: number
  done: number
  percent: number
  chkTotal: number
  chkDone: number
  checkPercent: number
}

interface CardLike {
  id?: string
  seq?: number
  title?: string
  updatedAt?: number
}

export interface SortedCard {
  id?: string
  seq?: number
  title?: string
  updatedAt?: number
}

export interface SortOption {
  value: string
  key: string
}

export interface RailGeometry {
  visible: boolean
  trackHeight: number
  thumbHeight: number
  ratio: number
}

export interface RailGeometryInput {
  viewport?: number
  content?: number
  thumbMin?: number
}

export interface RailPointerInput {
  viewport?: number
  content?: number
  trackHeight?: number
  thumbHeight?: number
  pointerY?: number
  grabOffset?: number
}

export interface Step {
  code: string
  rest: string
}

/** `percent` is tasks.md, `checkPercent` is checklist.md; the done gate reads both. */
export function planProgress(plan: PlanLike | null | undefined): Progress | null {
  if (!plan || !plan.ok) return null
  const total = Number(plan.tasksTotal) || 0, done = Number(plan.tasksDone) || 0
  const chkTotal = Number(plan.checklistTotal) || 0, chkDone = Number(plan.checklistDone) || 0
  const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
  return { total, done, percent: share(done, total), chkTotal, chkDone, checkPercent: share(chkDone, chkTotal) }
}

/** Archive window in days, mirrored from the host config for the UI copy. */
export const ARCHIVE_DAYS = 30

/* Global sort: client-side only; `seq` is the server order, ties fall back to it. */
export const SORT_KEY = 'dsh-union-taskboard:sort:v1'
export const SORT_MODES: readonly string[] = ['seq', 'updated', 'title']
export const SORT_OPTIONS: readonly SortOption[] = [
  { value: 'seq:asc', key: 'sort.seqAsc' }, { value: 'seq:desc', key: 'sort.seqDesc' },
  { value: 'updated:desc', key: 'sort.updatedDesc' }, { value: 'updated:asc', key: 'sort.updatedAsc' },
  { value: 'title:asc', key: 'sort.titleAsc' }, { value: 'title:desc', key: 'sort.titleDesc' },
]

export function sortCards<T extends CardLike>(cards: readonly T[] | null | undefined, mode: string | null | undefined, dir: string | null | undefined): T[] {
  const list = Array.isArray(cards) ? cards.slice() : []
  const key = SORT_MODES.indexOf(String(mode)) >= 0 ? String(mode) : 'seq', sign = dir === 'desc' ? -1 : 1
  const seqOf = (card: T | null | undefined): number => Number(card && card.seq) || 0
  list.sort((a, b) => {
    let delta = 0
    if (key === 'updated') delta = (Number(a && a.updatedAt) || 0) - (Number(b && b.updatedAt) || 0)
    else if (key === 'title') delta = String((a && a.title) || '').localeCompare(String((b && b.title) || ''), 'zh')
    else delta = seqOf(a) - seqOf(b)
    if (delta !== 0) return delta * sign
    const tie = seqOf(a) - seqOf(b)
    return tie !== 0 ? tie : String((a && a.id) || '').localeCompare(String((b && b.id) || ''))
  })
  return list
}

export function readSort(): SortState {
  const fallback: SortState = { mode: 'seq', dir: 'asc' }
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return fallback
    const raw = localStorage.getItem(SORT_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    const mode = parsed && SORT_MODES.indexOf(parsed.mode) >= 0 ? parsed.mode : 'seq'
    return { mode, dir: parsed && parsed.dir === 'desc' ? 'desc' : 'asc' }
  } catch { return fallback }
}

export function writeSort(next: { mode?: string | null; dir?: string | null } | null | undefined): SortState {
  const mode = next && SORT_MODES.indexOf(String(next.mode)) >= 0 ? String(next.mode) : 'seq', dir = next && next.dir === 'desc' ? 'desc' : 'asc'
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return { mode, dir }
    localStorage.setItem(SORT_KEY, JSON.stringify({ mode, dir }))
  } catch {
    // Private mode / quota: the in-memory choice still applies this session.
  }
  return { mode, dir }
}

export function parseSort(value: unknown): SortState {
  const [mode, dir] = String(value || '').split(':')
  return writeSort({ mode, dir })
}

/* Scroll rail: pure geometry, one `transform` on the thumb, never a re-render. */
export const RAIL_MIN_THUMB = 24
export const num = (v: unknown): number => Math.max(0, Number(v) || 0)

export function railGeometry(input: RailGeometryInput | null | undefined): RailGeometry {
  const viewport = num(input && input.viewport), content = num(input && input.content)
  const minThumb = Math.max(1, Number(input && input.thumbMin) || RAIL_MIN_THUMB)
  if (!(content > viewport) || viewport <= 0) return { visible: false, trackHeight: viewport, thumbHeight: viewport, ratio: viewport > 0 ? 1 : 0 }
  const ratio = viewport / content
  return { visible: true, trackHeight: viewport, thumbHeight: Math.min(viewport, Math.max(minThumb, Math.round(viewport * ratio))), ratio }
}

export function railScrollFromPointer(input: RailPointerInput | null | undefined): number {
  const viewport = num(input && input.viewport), content = num(input && input.content)
  const trackHeight = num(input && input.trackHeight), thumbHeight = num(input && input.thumbHeight)
  const pointerY = num(input && input.pointerY), grabOffset = num(input && input.grabOffset)
  const travel = trackHeight - thumbHeight
  const maxScroll = Math.max(0, content - viewport)
  if (travel <= 0 || maxScroll <= 0) return 0
  const top = Math.min(Math.max(0, pointerY - grabOffset), travel)
  return Math.round((top / travel) * maxScroll)
}

/** Paint the thumb from the body's current scroll; no state, no render. */
export function paintThumb(node: { scrollHeight?: number; clientHeight?: number; scrollTop?: number } | null | undefined, thumb: { style: { transform?: string } } | null | undefined, geo: RailGeometry | null | undefined): void {
  if (!node || !thumb || !geo || !geo.visible) return
  const maxScroll = Math.max(0, (node.scrollHeight || 0) - (node.clientHeight || 0)), travel = Math.max(0, geo.trackHeight - geo.thumbHeight)
  const top = maxScroll > 0 && travel > 0 ? Math.round(((node.scrollTop || 0) / maxScroll) * travel) : 0
  thumb.style.transform = 'translateY(' + top + 'px)'
}

export const shortId = (sessionId: unknown): string => { const text = String(sessionId || ''); return text.length > 8 ? text.slice(-8) : text }

/** Split a step line's leading task code from the rest; the chip renders the code. */
export const splitStep = (text: unknown): Step => {
  const m = /^([A-Za-z]{1,4}[-_]?\d+[A-Za-z0-9_.-]*)\s*[:：]?\s+/.exec(String(text || ''))
  return m ? { code: m[1], rest: String(text).slice(m[0].length) } : { code: '', rest: String(text || '') }
}

/* 60 字符封顶：题目可能一整段，道行只放首句，全文进 title。 */
export const askText = (text: unknown): string => { const value = String(text || ''); return value.length > 60 ? value.slice(0, 58) + '…' : value }
