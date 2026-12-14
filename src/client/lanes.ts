/**
 * The board's session lanes: the running strip, one lane row shared by the live
 * and stalled lists, and the row-list plumbing both need. Extracted verbatim
 * from the pre-migration `client.js`; the parity suite
 * (`test/client-lanes.test.mjs`) renders the same fixtures through
 * `client.js#__test` and these factories and compares the element trees.
 */
import { getHostCtx } from './core.js'
import { askText, shortId, splitStep } from './lookup.js'

/** The element shape the host's `React.createElement` returns; only tests read it. */
export type RenderNode = any
export type H = (type: unknown, props?: Record<string, unknown> | null, ...children: any[]) => RenderNode
export type Translate = (key: string) => string

export interface LaneAsk {
  kind?: string
  count?: number
  question?: string
}

export interface LaneEntry {
  status?: string
  title?: string
}

export interface LaneItem {
  sessionId: string
  percent?: number
  state?: string
  objective?: string
  planSlug?: string
  planTitle?: string
  total?: number
  done?: number
  todoDone?: number
  todoTotal?: number
  etaMin?: number
  bound?: boolean
  cardId?: string
  step?: string
  doing?: number
  blocked?: number
  items?: LaneEntry[]
  ask?: LaneAsk | null
}

export interface RunningItem {
  sessionId?: string
  percent?: number
}

export interface RunningStripProps {
  running?: RunningItem[]
  t: Translate
}

export interface LaneRowProps {
  item: LaneItem
  open?: boolean
  onToggle?: () => void
  copied?: string
  onCopy?: (sessionId: string) => void
  onOpenSession?: (sessionId: string) => void
  t: Translate
}

export interface LaneListProps {
  lane?: LaneItem[]
  stalled?: LaneItem[]
  onOpenSession?: (sessionId: string) => void
  t: Translate
}

export interface LaneRows {
  openId: string | null
  copied: string
  toggle: (id: string) => void
  copy: (id: string) => void
}

export interface LaneRuntime {
  h: H
  useState: <T>(initial: T) => [T, (next: T) => void]
}

/** The host context slice `probeService` reads: reflect, get, or a plain member. */
export interface ServiceContext {
  reflect?: { get?: (name: string) => unknown } | null
  get?: (name: string) => unknown
  [member: string]: unknown
}

export interface Lanes {
  probeService: (ctx: ServiceContext | null | undefined, name: string) => unknown
  openHostSession: (sessionId: unknown) => boolean
  copyText: (text: unknown) => Promise<boolean>
  askStrip: (item: LaneItem, t: Translate) => RenderNode
  laneMeta: (item: LaneItem, t: Translate) => RenderNode[]
  LaneRow: (props: LaneRowProps) => RenderNode
  useLaneRows: () => LaneRows
  LiveLane: (props: LaneListProps) => RenderNode
  StalledLane: (props: LaneListProps) => RenderNode
  RunningStrip: (props: RunningStripProps) => RenderNode
}

export function createLanes(runtime: LaneRuntime): Lanes {
  const { h, useState } = runtime

  function RunningStrip({ running, t }: RunningStripProps): RenderNode {
    const list = Array.isArray(running) ? running : []
    if (list.length === 0) return null
    const chips = list.map(session => h('span', { className: 'utb-chip utb-running-chip', key: session.sessionId, title: session.sessionId, 'data-percent': String(session.percent) }, shortId(session.sessionId) + ' ' + session.percent + '%'))
    return h('div', { className: 'utb-running', 'data-count': String(list.length) }, h('span', { className: 'utb-sub' }, t('running.label')), chips)
  }

  /* 宿主服务软读：未 inject 的服务不能硬读 ctx[name]，代理层会抛错且被吞掉。 */
  function probeService(ctx: ServiceContext | null | undefined, name: string): unknown {
    if (!ctx) return undefined
    const reflect = ctx.reflect
    if (reflect && typeof reflect.get === 'function') {
      try { const found = reflect.get(name); if (found !== undefined) return found } catch { /* 改走 get */ }
    }
    if (typeof ctx.get === 'function') {
      try { return ctx.get(name) } catch { return undefined }
    }
    try { return ctx[name] } catch { return undefined }
  }

  /* 双击打开会话：uiWorkspace.openSession 优先；宿主有 sessions.retain 时
     sessions.open 不写 mainView，禁止回退（否则点了等于没开）；全缺返回 false。 */
  function openHostSession(sessionId: unknown): boolean {
    const id = String(sessionId || '')
    if (!id) return false
    try {
      const workspace = probeService(getHostCtx() as ServiceContext | null, 'uiWorkspace') as { openSession?: (id: string) => void } | undefined
      if (workspace && typeof workspace.openSession === 'function') { workspace.openSession(id); return true }
      const sessions = probeService(getHostCtx() as ServiceContext | null, 'sessions') as { retain?: () => void; open?: (id: string) => void } | undefined
      if (sessions && typeof sessions.retain === 'function') return false
      if (sessions && typeof sessions.open === 'function') { sessions.open(id); return true }
      if (typeof window !== 'undefined' && typeof (window as { __dshSessionsOpen?: (id: string) => void }).__dshSessionsOpen === 'function') { (window as { __dshSessionsOpen?: (id: string) => void }).__dshSessionsOpen!(id); return true }
      if (typeof location !== 'undefined' && location) { location.hash = '#/session/' + encodeURIComponent(id); return true }
      return false
    } catch { return false }
  }

  /* 与左侧栏黄标同源同义：open 才脉动，continued（超时仍可答）只弱化。 */
  const askStrip = (item: LaneItem, t: Translate): RenderNode => (item.ask
    ? h('div', {
      className: 'utb-ask', 'data-ask-kind': item.ask.kind, 'data-ask-count': String(item.ask.count || 1),
      'data-pulse': item.ask.kind === 'open' ? 'true' : undefined,
      title: item.ask.question || t('exec.askHint'),
    },
      h('span', { className: 'utb-ask-dot', 'aria-hidden': 'true' }), h('span', { className: 'utb-ask-label' }, t('exec.ask')),
      item.ask.count > 1 ? h('span', { className: 'utb-chip utb-ask-chip' }, String(item.ask.count)) : null,
      h('span', { className: 'utb-ask-text' }, askText(item.ask.question)))
    : null)

  const laneMeta = (item: LaneItem, t: Translate): RenderNode[] => [
    /* Which plan this session is bound to. `planSlug` is '' when unbound, and
       the chip weakens to say so instead of hiding the field entirely: "no
       plan" is information, and an absent chip reads as "not loaded yet". */
    h('span', {
      key: 'planSlug',
      className: item.planTitle || item.planSlug ? 'utb-chip utb-lane-plan' : 'utb-chip utb-chip-mute utb-lane-plan',
      title: item.planTitle || item.planSlug
        ? t('exec.planName') + ': ' + (item.planTitle ? item.planTitle + (item.planSlug ? ' · ' + item.planSlug : '') : item.planSlug)
        : t('exec.noPlan'),
      'data-plan': item.planSlug || '', 'data-plan-title': item.planTitle || '',
    }, item.planTitle || item.planSlug || t('exec.noPlan')),
    item.total > 0 ? h('span', { key: 'plan' }, t('exec.plan') + ' ' + item.done + '/' + item.total) : null,
    item.todoTotal > 0 ? h('span', { key: 'todo' }, t('exec.todos') + ' ' + item.todoDone + '/' + item.todoTotal) : null,
    item.etaMin ? h('span', { key: 'eta' }, t('exec.eta') + ' ' + item.etaMin + 'm') : null,
    h('span', { key: 'bind', className: item.bound ? 'utb-chip' : 'utb-chip utb-chip-mute' }, item.bound ? t('exec.bound') + (item.cardId ? ' ' + item.cardId : '') : t('exec.unbound')),
  ].filter(Boolean)

  /* 复制完整 sessionId：短 uuid 只是显示，点一下要拿到能粘贴的全文。 */
  function copyText(text: unknown): Promise<boolean> {
    const value = String(text || '')
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(value).then(() => true, () => false)
    } catch { /* 降级到下一种方式 */ }
    try {
      const node = document.createElement('textarea')
      node.value = value
      node.style.position = 'fixed'
      node.style.opacity = '0'
      document.body.appendChild(node)
      node.select()
      const ok = document.execCommand && document.execCommand('copy')
      document.body.removeChild(node)
      return Promise.resolve(Boolean(ok))
    } catch { return Promise.resolve(false) }
  }

  /* One lane row, shared by the live list and the collapsed stalled list.
     Both lists must render the *same* tree: a stalled session is the same
     object one state later, so a second renderer would drift. */
  function LaneRow({ item, open, onToggle, copied, onCopy, onOpenSession, t }: LaneRowProps): RenderNode {
    const step = splitStep(item.step)
    const head = h('button', {
      type: 'button', className: 'utb-code utb-copy utb-copy-btn', title: t('exec.copyHint'),
      'aria-label': t('exec.copyId'), 'data-copied': copied === item.sessionId ? 'true' : 'false',
      onClick: (event: { stopPropagation?: () => void } | null) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
        if (onCopy) onCopy(item.sessionId)
      },
    }, copied === item.sessionId ? t('exec.copied') : shortId(item.sessionId))
    const detail = h('div', { className: 'utb-lane-detail' },
      h('div', { className: 'utb-lane-sub' },
        h('span', null, t('exec.doing') + ' ' + (item.doing || 0)), h('span', null, t('exec.blocked') + ' ' + (item.blocked || 0)),
        item.cardId ? h('span', null, t('exec.card') + ' ' + item.cardId) : null),
      (Array.isArray(item.items) ? item.items : []).slice(0, 4).map((entry, index) => h('div', { className: 'utb-lane-sub', key: index },
        h('span', { className: 'utb-chip' }, t('card.state.' + (entry.status === 'doing' ? 'running' : entry.status === 'blocked' ? 'stale' : 'offline'))),
        h('span', null, entry.title))))
    return h('div', {
      className: 'utb-lane-row', key: item.sessionId, 'data-session': item.sessionId, 'data-state': item.state, 'data-percent': String(item.percent),
      'data-open': open ? 'true' : 'false', title: item.sessionId,
      onClick: onToggle,
      onDoubleClick: () => { if (onOpenSession) onOpenSession(item.sessionId) },
    },
      h('div', { className: 'utb-lane-top' }, head, h('span', { className: 'utb-chip' }, t('card.state.' + (item.state || 'offline'))), h('span', { style: { marginLeft: 'auto' } }, item.percent + '%')),
      h('div', { className: 'utb-bar' }, h('div', { className: 'utb-bar-fill', style: { width: item.percent + '%' } })),
      h('div', { className: 'utb-lane-obj' }, item.objective || t('exec.none')), askStrip(item, t), h('div', { className: 'utb-lane-sub' }, ...laneMeta(item, t)),
      step.rest ? h('div', { className: 'utb-lane-step' }, step.code ? h('span', { className: 'utb-chip utb-code' }, step.code) : null, h('span', null, step.rest)) : null,
      open ? detail : null)
  }

  /* Row-list plumbing both lanes need: one expanded row at a time, one copied id. */
  function useLaneRows(): LaneRows {
    const [openId, setOpenId] = useState<string | null>(null), [copied, setCopied] = useState('')
    return {
      openId, copied,
      toggle: (id: string) => setOpenId(openId === id ? null : id),
      copy: (id: string) => { copyText(id).then(ok => setCopied(ok ? id : '')) },
    }
  }

  function LiveLane({ lane: rowsIn, onOpenSession, t }: LaneListProps): RenderNode {
    const list = Array.isArray(rowsIn) ? rowsIn : []
    const rows = useLaneRows()
    if (list.length === 0) return null
    const waiting = list.filter(row => row.ask).length
    return h('div', { className: 'utb-lane', 'data-count': String(list.length), 'data-waiting': String(waiting) },
      h('div', { className: 'utb-lane-head' }, h('span', null, t('exec.title')),
        waiting > 0 ? h('span', { className: 'utb-chip utb-ask-chip' }, t('exec.askCount').replace('{n}', String(waiting))) : null,
        h('span', { className: 'utb-col-count' }, String(list.length))),
      list.map(item => LaneRow({
        item, open: rows.openId === item.sessionId, onToggle: () => rows.toggle(item.sessionId),
        copied: rows.copied, onCopy: rows.copy, onOpenSession, t,
      })))
  }

  /* Sessions that stopped without finishing. Collapsed by default and absent
     entirely at 0: a dead session is worth one line of quiet evidence, not a
     block competing with what is actually running. */
  function StalledLane({ stalled: rowsIn, onOpenSession, t }: LaneListProps): RenderNode {
    const list = Array.isArray(rowsIn) ? rowsIn : []
    const [expanded, setExpanded] = useState(false)
    const rows = useLaneRows()
    if (list.length === 0) return null
    return h('div', { className: 'utb-stalled', 'data-count': String(list.length), 'data-open': expanded ? 'true' : 'false' },
      h('button', {
        type: 'button', className: 'utb-stalled-head', title: t('exec.stalledHint'),
        'aria-expanded': expanded ? 'true' : 'false',
        onClick: () => setExpanded(!expanded),
      },
        h('span', null, t('exec.stalled') + ' ' + list.length),
        h('span', { className: 'utb-col-count' }, expanded ? '▾' : '▸')),
      expanded ? list.map(item => LaneRow({
        item, open: rows.openId === item.sessionId, onToggle: () => rows.toggle(item.sessionId),
        copied: rows.copied, onCopy: rows.copy, onOpenSession, t,
      })) : null)
  }

  return { probeService, openHostSession, copyText, askStrip, laneMeta, LaneRow, useLaneRows, LiveLane, StalledLane, RunningStrip }
}
