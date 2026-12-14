/**
 * The board's card surface: one card row, the plan bar under it and the archive
 * button. Extracted verbatim from the pre-migration `client.js`;
 * `test/client-modules.test.mjs` renders the same fixtures through
 * `client.js#__test` and these factories and compares the element trees.
 */
import { planProgress } from './lookup.js'
import type { Progress } from './lookup.js'
import type { H, RenderNode, Translate } from './lanes.js'

export interface CardAsk {
  kind?: string
  count?: number
  question?: string
}

export interface CardPlan {
  ok?: boolean
  tasksTotal?: number | string | null
  tasksDone?: number | string | null
  checklistTotal?: number | string | null
  checklistDone?: number | string | null
  currentPhase?: string
}

export interface CardBinding {
  sessionId: string
}

export interface CardModel {
  id: string
  code?: string
  title?: string
  source?: string
  stage?: string
  revision?: number
  objective?: string
  requirements?: string
  acceptance?: string
  planSlug?: string
  archived?: boolean
  sessionPercent?: number | null
  anchorState?: string
  ask?: CardAsk | null
  bindings?: CardBinding[]
  plan?: CardPlan | null
}

export interface CardProps {
  card: CardModel
  t: Translate
  onOpen?: (card: CardModel) => void
  onDragStart?: (card: CardModel) => void
  dragging?: boolean
  onArchive?: (card: CardModel) => void
  onUnarchive?: (card: CardModel) => void
}

export interface CardsRuntime {
  h: H
}

export interface Cards {
  Card: (props: CardProps) => RenderNode
  metaChip: (text: string) => RenderNode
  chipCard: (percent: number | null | undefined, label: string) => RenderNode
  planBar: (progress: Progress, card: CardModel, t: Translate) => RenderNode
  archiveButton: (card: CardModel, archived: boolean, onArchive?: (card: CardModel) => void, onUnarchive?: (card: CardModel) => void, t?: Translate) => RenderNode
}

export function createCards(runtime: CardsRuntime): Cards {
  const { h } = runtime

  function Card({ card, t, onOpen, onDragStart, dragging, onArchive, onUnarchive }: CardProps): RenderNode {
    const progress = planProgress(card.plan)
    const bindings = Array.isArray(card.bindings) ? card.bindings : []
    const archived = Boolean(card.archived)
    return h('div', {
      className: 'utb-card', draggable: true,
      'data-archived': archived ? 'true' : undefined, 'data-dragging': dragging ? 'true' : undefined,
      onClick: onOpen ? () => onOpen(card) : undefined,
      onDragStart: (event: { dataTransfer?: { setData?: (type: string, value: string) => void } } | null) => {
        if (event && event.dataTransfer && typeof event.dataTransfer.setData === 'function') event.dataTransfer.setData('text/plain', card.id)
        if (onDragStart) onDragStart(card)
      },
    },
      h('div', { className: 'utb-card-top' },
        h('span', { className: 'utb-code' }, card.code || ''),
        h('span', { className: 'utb-chip' }, t('card.source.' + (card.source || 'manual'))),
        archived ? h('span', { className: 'utb-chip' }, t('card.archived')) : null,
        card.revision ? h('span', { style: { marginLeft: 'auto' } }, 'r' + card.revision) : null,
      ),
      h('div', { className: 'utb-card-title' }, card.title || ''),
      progress ? planBar(progress, card, t) : h('div', { className: 'utb-meta' }, h('span', null, t('card.noPlan'))),
      chipCard(card.sessionPercent, t('card.sessions')),
      card.anchorState ? metaChip(t('card.state.' + card.anchorState)) : null,
      card.ask ? h('div', { className: 'utb-meta' }, h('span', {
        className: 'utb-chip utb-ask-chip', 'data-ask-kind': card.ask.kind,
        title: card.ask.question || t('card.askHint'),
      }, t('card.ask') + (card.ask.count > 1 ? ' ' + card.ask.count : ''))) : null,
      bindings.length === 0 ? null : metaChip(t('card.bindings') + ' ' + bindings.length),
      card.stage !== 'done' || (!onArchive && !onUnarchive) ? null : archiveButton(card, archived, onArchive, onUnarchive, t),
    )
  }

  /** One meta row holding a single chip; `null` when there is nothing to show. */
  const metaChip = (text: string): RenderNode => h('div', { className: 'utb-meta' }, h('span', { className: 'utb-chip' }, text))
  const chipCard = (percent: number | null | undefined, label: string): RenderNode => (percent === null || percent === undefined ? null : metaChip(label + ' ' + percent + '%'))

  /* The bar shows `tasks.md`; the chips show it next to the checklist, because
     the done gate needs the checklist complete even at 100% tasks. */
  function planBar(progress: Progress, card: CardModel, t: Translate): RenderNode {
    const chk = progress.chkTotal > 0
      ? h('span', { className: 'utb-chip', 'data-complete': progress.checkPercent >= 100 ? 'true' : 'false' }, t('card.checklist') + ' ' + progress.checkPercent + '%')
      : null
    return h('div', null,
      h('div', { className: 'utb-bar', title: t('card.planProgress') },
        h('div', { className: 'utb-bar-fill', style: { width: progress.percent + '%' } })),
      h('div', { className: 'utb-meta' },
        h('span', null, progress.done + '/' + progress.total),
        h('span', { className: 'utb-chip' }, t('card.tasks') + ' ' + progress.percent + '%'),
        chk,
        card.plan && card.plan.currentPhase ? h('span', null, '· ' + card.plan.currentPhase) : null,
      ))
  }

  function archiveButton(card: CardModel, archived: boolean, onArchive: ((card: CardModel) => void) | undefined, onUnarchive: ((card: CardModel) => void) | undefined, t?: Translate): RenderNode {
    const translate = t || ((key: string) => key)
    return h('div', { className: 'utb-meta' }, h('button', {
      type: 'button', className: 'utb-btn utb-btn-xs', 'data-role': archived ? 'unarchive' : 'archive',
      onClick: (event: { stopPropagation?: () => void } | null) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
        const run = archived ? onUnarchive : onArchive
        if (run) run(card)
      },
    }, archived ? translate('archive.restore') : translate('archive.card')))
  }

  return { Card, metaChip, chipCard, planBar, archiveButton }
}
