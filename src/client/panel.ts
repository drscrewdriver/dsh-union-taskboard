/**
 * The board's column scaffolding: one zone column (header, scroll body, scroll
 * rail, live/stalled lanes, cards, archived group) and the global sort selector.
 * Extracted verbatim from the pre-migration `client.js`;
 * `test/client-modules.test.mjs` renders the same fixtures through the legacy
 * components and these factories and compares the element trees.
 */
import { paintThumb, railGeometry, railScrollFromPointer, SORT_MODES, SORT_OPTIONS } from './lookup.js'
import type { RailGeometry } from './lookup.js'
import type { CardModel, CardProps } from './cards.js'
import type { H, LaneItem, LaneListProps, RenderNode, Translate } from './lanes.js'

export interface ScrollNode {
  clientHeight: number
  scrollHeight: number
  scrollTop: number
  getBoundingClientRect?: () => { top: number }
}

export interface SortStateLike {
  mode?: string
  dir?: string
}

export interface ColumnProps {
  stage: string
  cards: CardModel[]
  archivedCards?: CardModel[] | null
  archivedOpen?: boolean
  onToggleArchived?: () => void
  t: Translate
  onOpen?: (card: CardModel) => void
  onDragStart?: (card: CardModel) => void
  onDrop?: (id: string, stage: string) => void
  dropTarget?: boolean | string
  onArchive?: (card: CardModel) => void
  onUnarchive?: (card: CardModel) => void
  lane?: LaneItem[]
  stalled?: LaneItem[]
  onOpenSession?: (sessionId: string) => void
}

export interface SortSelectProps {
  sort?: SortStateLike | null
  onChange?: (value: string) => void
  t: Translate
}

export interface PanelRuntime {
  h: H
  useState: <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void]
  useRef: <T>(initial: T | null) => { current: T | null }
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => T
  useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void
  Card: (props: CardProps) => RenderNode
  LiveLane: (props: LaneListProps) => RenderNode
  StalledLane: (props: LaneListProps) => RenderNode
}

export interface Panel {
  Column: (props: ColumnProps) => RenderNode
  SortSelect: (props: SortSelectProps) => RenderNode
}

export function createPanel(runtime: PanelRuntime): Panel {
  const { h, useState, useRef, useCallback, useEffect, Card, LiveLane, StalledLane } = runtime

  /* Column = header + scroll body + rail; no overflow hides the rail. */
  function Column({ stage, cards, archivedCards, archivedOpen, onToggleArchived, t, onOpen, onDragStart, onDrop, dropTarget, onArchive, onUnarchive, lane, stalled, onOpenSession }: ColumnProps): RenderNode {
    const bodyRef = useRef<ScrollNode | null>(null), thumbRef = useRef<{ style: { height?: string; transform?: string } } | null>(null), releaseRef = useRef<(() => void) | null>(null)
    const [rail, setRail] = useState<RailGeometry>({ visible: false, trackHeight: 0, thumbHeight: 0, ratio: 0 })
    const dropKind = dropTarget === true ? 'advance' : dropTarget || undefined
    const hasLane = Boolean(lane && lane.length > 0)
    const hasStalled = stage === 'parked' && Boolean(stalled && stalled.length > 0)
    const measure = useCallback(() => {
      const node = bodyRef.current
      if (!node) return
      const next = railGeometry({ viewport: node.clientHeight, content: node.scrollHeight })
      setRail((previous: RailGeometry) => (
        previous.visible === next.visible
        && previous.trackHeight === next.trackHeight
        && previous.thumbHeight === next.thumbHeight
          ? previous
          : next
      ))
      paintThumb(node, thumbRef.current, next)
    }, [])
    useEffect(() => {
      measure()
      return () => {
        if (releaseRef.current) {
          releaseRef.current()
          releaseRef.current = null
        }
      }
    }, [measure, cards.length])
    const onScroll = useCallback(() => {
      paintThumb(bodyRef.current, thumbRef.current, rail)
    }, [rail])
    const startDrag = useCallback((event: { preventDefault?: () => void; clientY?: number } | null, fromThumb: boolean) => {
      const node = bodyRef.current
      if (!node || !rail.visible) return
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { top: 0 }
      const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight)
      const travel = Math.max(0, rail.trackHeight - rail.thumbHeight)
      const thumbTop = maxScroll > 0 && travel > 0 ? (node.scrollTop / maxScroll) * travel : 0
      const pointerY = Number(event && event.clientY) || 0
      const grabOffset = fromThumb ? Math.max(0, pointerY - (rect.top + thumbTop)) : 0
      const move = (moveEvent: { clientY?: number } | null) => {
        node.scrollTop = railScrollFromPointer({
          pointerY: (Number(moveEvent && moveEvent.clientY) || 0) - rect.top,
          grabOffset,
          thumbHeight: rail.thumbHeight,
          trackHeight: rail.trackHeight,
          content: node.scrollHeight,
          viewport: node.clientHeight,
        })
        paintThumb(node, thumbRef.current, rail)
      }
      if (releaseRef.current) releaseRef.current()
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        move(event)
        return
      }
      const up = () => {
        window.removeEventListener('pointermove', move as unknown as EventListener)
        window.removeEventListener('pointerup', up)
        if (releaseRef.current === up) releaseRef.current = null
      }
      window.addEventListener('pointermove', move as unknown as EventListener)
      window.addEventListener('pointerup', up)
      releaseRef.current = up
      move(event)
    }, [rail])
    return h('div', {
      className: 'utb-col', 'data-drop': dropKind,
      onDragOver: (event: { preventDefault?: () => void } | null) => {
        if (!dropTarget || !event) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
      },
      onDrop: (event: { preventDefault?: () => void; dataTransfer?: { getData?: (type: string) => string } } | null) => {
        let id = ''
        try { id = event && event.dataTransfer && event.dataTransfer.getData ? event.dataTransfer.getData('text/plain') : '' } catch { id = '' }
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (onDrop) onDrop(id, stage)
      },
    },
      h('div', { className: 'utb-col-head' },
        h('span', null, t('zone.' + stage)),
        h('span', { className: 'utb-col-count' }, String(cards.length)),
        archivedCards && archivedCards.length > 0 && onToggleArchived
          ? h('button', {
            type: 'button', className: 'utb-btn utb-btn-xs utb-col-archived',
            'data-open': archivedOpen ? 'true' : 'false', 'aria-expanded': archivedOpen ? 'true' : 'false',
            onClick: onToggleArchived,
          }, t('archive.folder') + ' ' + archivedCards.length)
          : null,
      ),
      h('div', { className: 'utb-col-scroll' },
        h('div', { className: 'utb-col-body', ref: bodyRef, onScroll },
          hasLane ? h(LiveLane, { lane, onOpenSession, t }) : null,
          /* Only non-running unfinished work is rendered under the parked
             column; completed cards belong to the done column alone. */
          hasStalled ? h(StalledLane, { stalled, onOpenSession, t }) : null,
          cards.length === 0
            ? (hasLane || hasStalled ? null : h('div', { className: 'utb-empty' }, t('page.empty')))
            : cards.map(card => h(Card, { key: card.id, card, t, onOpen, onDragStart, onArchive, onUnarchive })),
          archivedCards && archivedCards.length > 0 && archivedOpen
            ? h('div', { className: 'utb-archived-group', 'data-zone': 'archived' }, archivedCards.map(card => h(Card, { key: card.id, card, t, onOpen, onDragStart, onArchive, onUnarchive })))
            : null,
        ),
        h('div', {
          className: 'utb-rail', 'data-visible': rail.visible ? 'true' : 'false', 'aria-hidden': 'true',
          onPointerDown: (event: { preventDefault?: () => void; clientY?: number }) => startDrag(event, false),
        }, h('div', {
          className: 'utb-rail-thumb', ref: thumbRef,
          style: { height: Math.max(0, rail.thumbHeight) + 'px' },
          onPointerDown: (event: { stopPropagation?: () => void; preventDefault?: () => void; clientY?: number }) => {
            // The rail also listens; without this the thumb starts two drags
            // and the track's grabOffset=0 wins the last write.
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
            startDrag(event, true)
          },
        })),
      ),
    )
  }

  /* Global sort selector: one `<select>` for all five columns, six choices. */
  function SortSelect({ sort, onChange, t }: SortSelectProps): RenderNode {
    const mode = sort && SORT_MODES.indexOf(String(sort.mode)) >= 0 ? String(sort.mode) : 'seq'
    const value = mode + ':' + (sort && sort.dir === 'desc' ? 'desc' : 'asc')
    return h('label', { className: 'utb-sort' }, h('span', { className: 'utb-sub' }, t('sort.label')),
      h('select', {
        className: 'utb-select', value, 'aria-label': t('sort.label'),
        onChange: (event: { target?: { value?: string } } | null) => { if (onChange) onChange(event && event.target && event.target.value !== undefined ? event.target.value : value) },
      }, SORT_OPTIONS.map(option => h('option', { key: option.value, value: option.value }, t(option.key)))))
  }

  return { Column, SortSelect }
}
