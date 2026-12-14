/**
 * codeplan artifact parser. `.agents/plans/<slug>/tasks.md` is the standard for
 * the plan zone, so parsing must tolerate what real plans contain: CRLF, a UTF-8
 * BOM, `## Phase N: title` headers, and completed rows carrying
 * `✅（验证：…）` suffixes.
 */

const PHASE_RE = /^##\s+Phase\s+(\d+)\s*[:：]?\s*(.*)$/i
const ITEM_RE = /^\s*-\s*\[([ xX])\]\s*(.*)$/
const HEADING_RE = /^#{1,6}\s+/
const MUST_PASS_RE = /^(must pass|必过|必须通过)/i
const SHOULD_PASS_RE = /^(should pass|建议通过)/i

/** One `## Phase N: title` bucket with its own checkbox counts. */
export interface PlanPhase {
  name: string
  index: number
  total: number
  done: number
}

/** One unchecked task, in file order, with the phase it belongs to. */
export interface PlanNextItem {
  text: string
  phase: string
}

/** Result of parsing a `tasks.md`. */
export interface ParsedTasks {
  ok: boolean
  total: number
  done: number
  phases: PlanPhase[]
  currentPhase: string
  nextItems: PlanNextItem[]
}

/** One checklist bucket (`Must Pass` / `Should Pass`). */
export interface ChecklistBucket {
  total: number
  done: number
}

/** Result of parsing a `checklist.md`. */
export interface ParsedChecklist {
  ok: boolean
  mustPass: ChecklistBucket
  shouldPass: ChecklistBucket
}

/**
 * Strip a leading BOM and normalize line endings to `\n`.
 * @param text - raw file text
 * @returns normalized text
 */
export function normalizeText(text: unknown): string {
  if (typeof text !== 'string') return ''
  let out = text
  if (out.charCodeAt(0) === 0xfeff) out = out.slice(1)
  return out.replace(/\r\n?/g, '\n')
}

/**
 * Count checkbox tasks and group them by phase.
 * @param text - `tasks.md` content
 * @returns `{ok, total, done, phases, currentPhase, nextItems}`
 */
export function parseTasks(text: unknown): ParsedTasks {
  const source = normalizeText(text)
  const phases: PlanPhase[] = []
  const nextItems: PlanNextItem[] = []
  let total = 0
  let done = 0
  let current: PlanPhase | null = null
  for (const rawLine of source.split('\n')) {
    const line = rawLine.trimEnd()
    if (!line) continue
    const phase = PHASE_RE.exec(line)
    if (phase) {
      current = { name: phase[2].trim() || `Phase ${phase[1]}`, index: Number(phase[1]), total: 0, done: 0 }
      phases.push(current)
      continue
    }
    if (HEADING_RE.test(line)) {
      current = null
      continue
    }
    const item = ITEM_RE.exec(line)
    if (!item) continue
    const isDone = item[1].toLowerCase() === 'x'
    total += 1
    if (isDone) done += 1
    if (current) {
      current.total += 1
      if (isDone) current.done += 1
    }
    if (!isDone && nextItems.length < 5) {
      nextItems.push({ text: item[2].trim(), phase: current ? current.name : '' })
    }
  }
  const open = phases.find(phase => phase.total > 0 && phase.done < phase.total)
  const currentPhase = open ?? (phases.length > 0 ? phases[phases.length - 1] : null)
  return {
    ok: total > 0,
    total,
    done,
    phases,
    currentPhase: currentPhase ? currentPhase.name : '',
    nextItems,
  }
}

/**
 * Count checklist rows per section. Rows outside `Must Pass` / `Should Pass`
 * are ignored so the完成 gate cannot be satisfied by an unrelated list.
 * @param text - `checklist.md` content
 * @returns `{ok, mustPass:{total,done}, shouldPass:{total,done}}`
 */
export function parseChecklist(text: unknown): ParsedChecklist {
  const source = normalizeText(text)
  const result: ParsedChecklist = { ok: false, mustPass: { total: 0, done: 0 }, shouldPass: { total: 0, done: 0 } }
  let section: 'must' | 'should' | null = null
  for (const rawLine of source.split('\n')) {
    const line = rawLine.trimEnd()
    if (!line) continue
    if (HEADING_RE.test(line)) {
      const title = line.replace(/^#{1,6}\s+/, '').trim()
      section = MUST_PASS_RE.test(title) ? 'must' : SHOULD_PASS_RE.test(title) ? 'should' : null
      continue
    }
    if (!section) continue
    const item = ITEM_RE.exec(line)
    if (!item) continue
    const bucket = section === 'must' ? result.mustPass : result.shouldPass
    bucket.total += 1
    if (item[1].toLowerCase() === 'x') bucket.done += 1
  }
  result.ok = result.mustPass.total + result.shouldPass.total > 0
  return result
}

/**
 * First `# Spec: <title>` heading of a `spec.md`, used as the imported card title.
 * @param text - `spec.md` content
 * @returns the title or an empty string
 */
export function parseSpecTitle(text: unknown): string {
  for (const rawLine of normalizeText(text).split('\n')) {
    const match = /^#\s*(?:Spec\s*[:：]\s*)?(.+)$/i.exec(rawLine.trimEnd())
    if (match) return match[1].trim()
  }
  return ''
}
