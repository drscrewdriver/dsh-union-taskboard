/**
 * The detail drawer: edit fields, pick a plan slug, bind sessions, read the
 * timeline and accept a card. Extracted verbatim from the pre-migration
 * `client.js`; `test/client-modules.test.mjs` compares the rendered tree.
 */
import type { CardBinding, CardModel } from './cards.js'
import type { H, RenderNode, Translate } from './lanes.js'

export interface PlanOption {
  slug: string
}

export interface SessionOption {
  sessionId: string
  percent?: number
}

export interface TimelineEvent {
  cursor: number
  kind?: string
  actor?: string
}

export interface DetailProps {
  card: CardModel | null | undefined
  plans?: PlanOption[]
  sessions?: SessionOption[]
  events?: TimelineEvent[]
  t: Translate
  onClose?: () => void
  onSave?: (input: Record<string, unknown>) => void
  onBind?: (input: { id: string; sessionId: string; op: 'bind' | 'unbind' }) => void
  onAccept?: (card: CardModel, note: string) => void
}

export interface DrawerRuntime {
  h: H
  useState: <T>(initial: T) => [T, (next: T) => void]
}

export interface Drawer {
  Detail: (props: DetailProps) => RenderNode
}

export function createDrawer(runtime: DrawerRuntime): Drawer {
  const { h, useState } = runtime

  /* Detail drawer: edit fields, pick a plan slug, bind sessions, read the timeline. */
  function Detail({ card, plans, sessions, events, t, onClose, onSave, onBind, onAccept }: DetailProps): RenderNode {
    if (!card) return null
    const [form, setForm] = useState({ objective: card.objective || '', requirements: card.requirements || '', acceptance: card.acceptance || '', planSlug: card.planSlug || '' }) as [{ objective: string; requirements: string; acceptance: string; planSlug: string }, (next: { objective: string; requirements: string; acceptance: string; planSlug: string }) => void]
    const [note, setNote] = useState('')
    const planList = Array.isArray(plans) ? plans : [], sessionList = Array.isArray(sessions) ? sessions : [], timeline = Array.isArray(events) ? events : []
    const bindings: CardBinding[] = Array.isArray(card.bindings) ? card.bindings : []
    /* 人工验收要一个备注位：checklist 未满 90% 时，这条备注就是过闸的唯一凭据。 */
    const canAccept = card.stage === 'plan' || card.stage === 'execution'
    const update = (key: keyof typeof form) => (event: { target?: { value?: string } } | null) => setForm({ ...form, [key]: event && event.target && event.target.value !== undefined ? event.target.value : '' })
    const field = (key: 'objective' | 'requirements' | 'acceptance') => h('label', { className: `utb-field utb-detail-${key}`, key },
      h('span', null, t('detail.' + key)),
      h('textarea', { name: key, rows: 3, value: form[key], onChange: update(key) }),
    )
    return h('div', { className: 'utb-detail', onClick: (event: { target?: unknown; currentTarget?: unknown } | null) => { if (event && event.target === event.currentTarget && onClose) onClose() } },
      h('div', { className: 'utb-drawer' },
        h('div', { className: 'utb-drawer-head' },
          h('span', { className: 'utb-code' }, card.code || ''), h('span', null, card.title || ''),
          h('button', { type: 'button', className: 'utb-btn', style: { marginLeft: 'auto' }, onClick: () => onClose && onClose() }, t('page.close')),
        ),
        h('div', { className: 'utb-meta' },
          h('span', { className: 'utb-chip' }, t('card.source.' + (card.source || 'manual'))), card.stage ? h('span', { className: 'utb-chip' }, t('zone.' + card.stage)) : null,
          h('span', null, 'r' + (card.revision || 0)),
        ),
        field('objective'),
        field('requirements'),
        field('acceptance'),
        h('label', { className: 'utb-field utb-detail-plan' },
          h('span', null, t('detail.plan')),
          h('select', { name: 'planSlug', value: form.planSlug, onChange: update('planSlug') },
            h('option', { value: '' }, t('detail.noPlan')),
            planList.map(plan => h('option', { key: plan.slug, value: plan.slug }, plan.slug)),
          ),
        ),
        h('div', { className: 'utb-field utb-detail-sessions' },
          h('span', null, t('detail.sessions')),
          sessionList.length === 0
            ? h('div', { className: 'utb-empty' }, t('detail.none'))
            : sessionList.map(session => {
              const bound = bindings.some(binding => binding.sessionId === session.sessionId)
              return h('div', { className: 'utb-meta', key: session.sessionId },
                h('span', { className: 'utb-code' }, session.sessionId),
                session.percent === undefined ? null : h('span', { className: 'utb-chip' }, session.percent + '%'),
                h('button', {
                  type: 'button', className: 'utb-btn',
                  onClick: () => onBind && onBind({ id: card.id, sessionId: session.sessionId, op: bound ? 'unbind' : 'bind' }),
                }, bound ? t('detail.unbind') : t('detail.bind')),
              )
            }),
        ),
        h('div', { className: 'utb-field utb-detail-timeline' },
          h('span', null, t('detail.timeline')),
          timeline.length === 0
            ? h('div', { className: 'utb-empty' }, t('detail.none'))
            : h('div', { className: 'utb-timeline' }, timeline.slice(-30).map(event => h('div', { className: 'utb-timeline-row', key: event.cursor }, h('span', null, '#' + event.cursor), h('span', null, event.kind || ''), h('span', null, event.actor || '')))),
        ),
        h('div', { className: 'utb-meta', style: { marginTop: 'auto' } },
          canAccept ? h('button', { type: 'button', className: 'utb-btn utb-detail-accept', onClick: () => onAccept && onAccept(card, note) }, t('detail.accept')) : null,
          h('button', { type: 'button', className: 'utb-btn utb-detail-save', onClick: () => onSave && onSave({ action: 'update', id: card.id, actor: 'user', revision: card.revision, objective: form.objective, requirements: form.requirements, acceptance: form.acceptance, planSlug: form.planSlug }) }, t('detail.save')),
        ),
        canAccept ? h('label', { className: 'utb-field utb-detail-confirm' },
          h('span', null, t('detail.confirm')),
          h('textarea', { name: 'confirm', rows: 2, value: note, onChange: (event: { target?: { value?: string } } | null) => setNote(event && event.target && event.target.value !== undefined ? event.target.value : '') }),
        ) : null,
      ),
    )
  }

  return { Detail }
}
