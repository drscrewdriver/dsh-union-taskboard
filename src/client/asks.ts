/**
 * The ask-plane surfaces: the orange "waiting for you" strip a lane row shows and
 * the chip a card shows. Extracted verbatim from the pre-migration `client.js`
 * (the strip used to live inside the lanes); `test/client-modules.test.mjs`
 * compares both against the trees the legacy components render.
 */
import { askText } from './lookup.js'
import type { H, RenderNode, Translate } from './lanes.js'

export interface LaneAsk {
  kind?: string
  count?: number
  question?: string
}

export interface AsksRuntime {
  h: H
}

export interface Asks {
  askStrip: (item: { ask?: LaneAsk | null }, t: Translate) => RenderNode
  askChip: (ask: LaneAsk | null | undefined, t: Translate) => RenderNode
}

export function createAsks(runtime: AsksRuntime): Asks {
  const { h } = runtime

  /* 与左侧栏黄标同源同义：open 才脉动，continued（超时仍可答）只弱化。 */
  const askStrip = (item: { ask?: LaneAsk | null }, t: Translate): RenderNode => (item.ask
    ? h('div', {
      className: 'utb-ask', 'data-ask-kind': item.ask.kind, 'data-ask-count': String(item.ask.count || 1),
      'data-pulse': item.ask.kind === 'open' ? 'true' : undefined,
      title: item.ask.question || t('exec.askHint'),
    },
      h('span', { className: 'utb-ask-dot', 'aria-hidden': 'true' }), h('span', { className: 'utb-ask-label' }, t('exec.ask')),
      (item.ask.count || 0) > 1 ? h('span', { className: 'utb-chip utb-ask-chip' }, String(item.ask.count)) : null,
      h('span', { className: 'utb-ask-text' }, askText(item.ask.question)))
    : null)

  /** The card-level waiting chip; the lane row owns the fuller strip above. */
  const askChip = (ask: LaneAsk | null | undefined, t: Translate): RenderNode => (ask
    ? h('div', { className: 'utb-meta' }, h('span', {
      className: 'utb-chip utb-ask-chip', 'data-ask-kind': ask.kind,
      title: ask.question || t('card.askHint'),
    }, t('card.ask') + ((ask.count || 0) > 1 ? ' ' + ask.count : '')))
    : null)

  return { askStrip, askChip }
}
