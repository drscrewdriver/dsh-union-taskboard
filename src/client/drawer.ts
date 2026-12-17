/**
 * The detail drawer: edit fields, pick a plan slug, bind sessions, read the
 * timeline and accept a card. Extracted from the pre-migration `client.js`.
 */
import type { CardBinding, CardModel } from './cards.js'
import { shortId } from './lookup.js'
import type { H, RenderNode, Translate } from './lanes.js'

export interface PlanOption {
  slug: string
}

export interface SessionOption {
  sessionId: string
  title?: string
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
  onBind?: (input: { id: string; sessionId: string; op: 'bind' | 'unbind'; sessionTitle?: string }) => void
  onAccept?: (card: CardModel, note: string, override?: boolean) => void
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
    const [query, setQuery] = useState('')
    const [acceptStep, setAcceptStep] = useState(0)
    const planList = Array.isArray(plans) ? plans : [], sessionList = Array.isArray(sessions) ? sessions : [], timeline = Array.isArray(events) ? events : []
    const bindings: CardBinding[] = Array.isArray(card.bindings) ? card.bindings : []
    /* 人工验收要一个备注位：checklist 未满 90% 或人工 override 时，这条备注就是凭据。 */
    const canAccept = card.stage === 'plan' || card.stage === 'execution' || card.stage === 'parked'
    const update = (key: keyof typeof form) => (event: { target?: { value?: string } } | null) => setForm({ ...form, [key]: event && event.target && event.target.value !== undefined ? event.target.value : '' })
    const field = (key: 'objective' | 'requirements' | 'acceptance') => h('label', { className: `utb-field utb-detail-${key}`, key },
      h('span', null, t('detail.' + key)),
      h('textarea', { name: key, rows: 3, value: form[key], onChange: update(key) }),
    )
    const boundIds = new Set(bindings.map(binding => String(binding.sessionId || '')))
    const q = String(query || '').trim().toLowerCase()
    const candidates = sessionList
      .filter(session => session && !boundIds.has(String(session.sessionId || '')))
      .filter(session => {
        if (!q) return true
        return String(session.title || '').toLowerCase().includes(q) || String(session.sessionId || '').toLowerCase().includes(q)
      })
      .slice(0, q ? 20 : 8)
    const plan = card.plan
    const planReadable = Boolean(plan && plan.ok !== false)
    const taskSummary = planReadable ? (Number(plan?.tasksDone ?? 0) || 0) + '/' + (Number(plan?.tasksTotal ?? 0) || 0) : t('detail.acceptUnreadable')
    const checklistSummary = planReadable ? (Number(plan?.checklistDone ?? 0) || 0) + '/' + (Number(plan?.checklistTotal ?? 0) || 0) : t('detail.acceptUnreadable')
    const trimmedNote = String(note || '').trim()
    const acceptConfirm = !canAccept ? null : acceptStep === 1
      ? h('div', { className: 'utb-accept-confirm', 'data-step': '1' },
        h('div', { className: 'utb-accept-title' }, t('detail.acceptConfirm1')),
        h('div', { className: 'utb-accept-summary' },
          h('span', { className: 'utb-chip' }, t('card.tasks') + ' ' + taskSummary),
          h('span', { className: 'utb-chip' }, t('card.checklist') + ' ' + checklistSummary),
        ),
        h('div', { className: 'utb-meta' },
          h('button', { type: 'button', className: 'utb-btn utb-accept-continue', onClick: () => setAcceptStep(2) }, t('detail.acceptContinue')),
          h('button', { type: 'button', className: 'utb-btn', onClick: () => setAcceptStep(0) }, t('detail.acceptCancel')),
        ),
      )
      : acceptStep === 2
        ? h('div', { className: 'utb-accept-confirm utb-accept-final', 'data-step': '2' },
          h('div', { className: 'utb-accept-warning' }, t('detail.acceptConfirm2')),
          trimmedNote ? null : h('div', { className: 'utb-empty utb-accept-required' }, t('detail.confirmRequired')),
          h('div', { className: 'utb-meta' },
            h('button', {
              type: 'button', className: 'utb-btn utb-detail-accept-final', disabled: !trimmedNote,
              onClick: () => {
                if (!trimmedNote) return
                setAcceptStep(0)
                if (onAccept) onAccept(card, note, true)
              },
            }, t('detail.acceptOverride')),
            h('button', { type: 'button', className: 'utb-btn', onClick: () => setAcceptStep(0) }, t('detail.acceptCancel')),
          ),
        )
        : null
    return h('div', { className: 'utb-detail', onClick: (event: { target?: unknown; currentTarget?: unknown } | null) => { if (event && event.target === event.currentTarget && onClose) onClose() } },
      h('div', { className: 'utb-drawer' },
        h('div', { className: 'utb-drawer-scroll' },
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
              planList.map(planOption => h('option', { key: planOption.slug, value: planOption.slug }, planOption.slug)),
            ),
          ),
          h('div', { className: 'utb-field utb-detail-sessions' },
            h('span', null, t('detail.sessions')),
            h('div', { className: 'utb-session-bound' },
              h('span', { className: 'utb-session-bound-label' }, t('detail.sessionBound')),
              bindings.length === 0
                ? h('div', { className: 'utb-empty' }, t('detail.none'))
                : bindings.map(binding => {
                  const sessionId = String(binding.sessionId || '')
                  return h('div', { className: 'utb-meta', key: 'bound-' + sessionId },
                    h('span', { className: 'utb-session-bound-name', title: sessionId }, binding.sessionTitle || binding.sessionId),
                    h('button', {
                      type: 'button', className: 'utb-btn utb-btn-xs',
                      onClick: () => onBind && onBind({ id: card.id, sessionId, op: 'unbind' }),
                    }, t('detail.unbind')),
                  )
                }),
            ),
            h('input', {
              type: 'search', className: 'utb-session-search', name: 'sessionSearch', placeholder: t('detail.sessionSearch'),
              value: query, onChange: (event: { target?: { value?: string } } | null) => setQuery(event && event.target && event.target.value !== undefined ? event.target.value : ''),
            }),
            sessionList.length === 0
              ? h('div', { className: 'utb-empty' }, t('detail.none'))
              : candidates.length === 0
                ? h('div', { className: 'utb-empty' }, t('detail.sessionNoMatch'))
                : h('div', { className: 'utb-session-options' }, candidates.map(session => {
                  const sessionId = String(session.sessionId || '')
                  const title = String(session.title || '')
                  return h('button', {
                    type: 'button', key: sessionId, className: 'utb-session-option', title: sessionId,
                    onClick: () => {
                      if (onBind) onBind({ id: card.id, sessionId, op: 'bind', sessionTitle: title || sessionId })
                      setQuery('')
                    },
                  },
                    h('span', { className: 'utb-session-option-name' }, title || shortId(sessionId)),
                    h('span', { className: 'utb-session-option-id' }, shortId(sessionId)),
                    session.percent === undefined ? null : h('span', { className: 'utb-chip' }, session.percent + '%'),
                  )
                })),
          ),
          h('div', { className: 'utb-field utb-detail-timeline' },
            h('span', null, t('detail.timeline')),
            timeline.length === 0
              ? h('div', { className: 'utb-empty' }, t('detail.none'))
              : h('div', { className: 'utb-timeline' }, timeline.slice(-30).map(event => h('div', { className: 'utb-timeline-row', key: event.cursor }, h('span', null, '#' + event.cursor), h('span', null, event.kind || ''), h('span', null, event.actor || '')))),
          ),
          canAccept ? h('label', { className: 'utb-field utb-detail-confirm' },
            h('span', null, t('detail.confirm')),
            h('textarea', { name: 'confirm', rows: 2, value: note, onChange: (event: { target?: { value?: string } } | null) => setNote(event && event.target && event.target.value !== undefined ? event.target.value : '') }),
          ) : null,
        ),
        h('div', { className: 'utb-drawer-foot' },
          acceptConfirm,
          h('div', { className: 'utb-drawer-actions' },
            canAccept && acceptStep === 0 ? h('button', { type: 'button', className: 'utb-btn utb-detail-accept', onClick: () => setAcceptStep(1) }, t('detail.accept')) : null,
            h('button', { type: 'button', className: 'utb-btn utb-detail-save', onClick: () => onSave && onSave({ action: 'update', id: card.id, actor: 'user', revision: card.revision, objective: form.objective, requirements: form.requirements, acceptance: form.acceptance, planSlug: form.planSlug }) }, t('detail.save')),
          ),
        ),
      ),
    )
  }

  return { Detail }
}
