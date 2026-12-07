window.__ModuleLoader__.load({
  id: 'dsh-union-taskboard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'unionTaskboard'
    const API = '/union-taskboard'
    const STAGES = ['concept', 'requirements', 'plan', 'execution', 'done']
    const STYLE_ID = 'dsh-union-taskboard-style'
    const POLL_MS = 5000

    /* Dictionaries mirror locale/zh.json and locale/en.json ; test/locale.test.mjs
       fails when they drift. The host route /union-taskboard/locale serves the
       same files for non-client consumers. */
    const LOCALES = {
  "zh": {
    "entry.title": "大任务板",
    "page.title": "大任务板",
    "page.subtitle": "概念 → 需求 → 计划 → 执行 → 完成",
    "page.close": "关闭",
    "page.refresh": "刷新",
    "page.scan": "重新扫描计划目录",
    "page.scanning": "扫描中…",
    "page.offline": "离线（SSE 断开，5s 轮询）",
    "page.online": "实时",
    "page.loading": "加载中…",
    "page.empty": "暂无卡片",
    "page.revision": "视图版本",
    "page.capability.sqliteMissing": "SQLite 不可用：账本降级",
    "page.capability.anchorMissing": "未检测到 progress-union：会话子进度不可用",
    "page.plansFound": "已发现计划",
    "zone.concept": "概念区",
    "zone.requirements": "需求区",
    "zone.plan": "计划区",
    "zone.execution": "执行区",
    "zone.done": "完成区",
    "card.planProgress": "计划进度",
    "card.currentPhase": "当前阶段",
    "card.noPlan": "无计划文件",
    "card.sessions": "会话",
    "card.source.plan": "导入",
    "card.source.manual": "手工",
    "card.source.model": "模型",
    "card.next": "下一步",
    "card.updated": "更新于"
  },
  "en": {
    "entry.title": "Task board",
    "page.title": "Task board",
    "page.subtitle": "Concept → Requirements → Plan → Execution → Done",
    "page.close": "Close",
    "page.refresh": "Refresh",
    "page.scan": "Rescan plan directories",
    "page.scanning": "Scanning…",
    "page.offline": "Offline (SSE down, 5s polling)",
    "page.online": "Live",
    "page.loading": "Loading…",
    "page.empty": "No cards yet",
    "page.revision": "View revision",
    "page.capability.sqliteMissing": "SQLite unavailable: ledger degraded",
    "page.capability.anchorMissing": "progress-union not detected: session sub-progress unavailable",
    "page.plansFound": "Plans found",
    "zone.concept": "Concept",
    "zone.requirements": "Requirements",
    "zone.plan": "Plan",
    "zone.execution": "Execution",
    "zone.done": "Done",
    "card.planProgress": "Plan progress",
    "card.currentPhase": "Current phase",
    "card.noPlan": "No plan file",
    "card.sessions": "Sessions",
    "card.source.plan": "Imported",
    "card.source.manual": "Manual",
    "card.source.model": "Model",
    "card.next": "Next",
    "card.updated": "Updated"
  }
}

    let translate = (key) => key
    const openListeners = new Set()
    let boardOpen = false

    function setBoardOpen(value) {
      boardOpen = Boolean(value)
      for (const listener of [...openListeners]) listener(boardOpen)
    }

    function useBoardOpen() {
      const [value, setValue] = useState(boardOpen)
      useEffect(() => {
        const listener = (next) => setValue(next)
        openListeners.add(listener)
        setValue(boardOpen)
        return () => openListeners.delete(listener)
      }, [])
      return value
    }

    const CSS = [
      '.utb-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:stretch;justify-content:center;background:rgba(8,10,14,.55);backdrop-filter:blur(2px)}',
      '.utb-panel{display:flex;flex-direction:column;width:min(1200px,96vw);height:min(860px,92vh);margin:auto;background:var(--dsw-alias-surface,#fff);color:var(--dsw-alias-text,#1c1f24);border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.28);overflow:hidden}',
      '.utb-head{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid rgba(127,127,127,.22);flex-wrap:wrap}',
      '.utb-title{font-size:15px;font-weight:650}',
      '.utb-sub{font-size:12px;opacity:.62}',
      '.utb-spacer{flex:1}',
      '.utb-btn{font:inherit;font-size:12px;padding:5px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer}',
      '.utb-btn[disabled]{opacity:.5;cursor:default}',
      '.utb-badge{font-size:11px;padding:3px 8px;border-radius:999px;border:1px solid rgba(127,127,127,.3)}',
      '.utb-badge.on{color:#0a7f4b;border-color:rgba(10,127,75,.5)}',
      '.utb-badge.off{color:#a55200;border-color:rgba(165,82,0,.5)}',
      '.utb-body{flex:1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;padding:12px;overflow:auto}',
      '.utb-col{display:flex;flex-direction:column;min-width:0;background:rgba(127,127,127,.06);border-radius:10px;overflow:hidden}',
      '.utb-col-head{display:flex;align-items:center;gap:6px;padding:9px 10px;font-size:12px;font-weight:600;border-bottom:1px solid rgba(127,127,127,.16)}',
      '.utb-col-count{margin-left:auto;font-weight:500;opacity:.6}',
      '.utb-col-body{display:flex;flex-direction:column;gap:8px;padding:8px;overflow:auto;min-height:64px}',
      '.utb-empty{font-size:11px;opacity:.5;padding:6px 4px}',
      '.utb-card{background:var(--dsw-alias-surface,#fff);border:1px solid rgba(127,127,127,.2);border-radius:9px;padding:9px;display:flex;flex-direction:column;gap:6px}',
      '.utb-card-top{display:flex;align-items:center;gap:6px;font-size:10px;opacity:.7}',
      '.utb-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
      '.utb-card-title{font-size:12.5px;line-height:1.35;font-weight:560;word-break:break-word}',
      '.utb-bar{height:5px;border-radius:999px;background:rgba(127,127,127,.24);overflow:hidden}',
      '.utb-bar-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#22c55e)}',
      '.utb-meta{display:flex;align-items:center;gap:6px;font-size:10.5px;opacity:.72;flex-wrap:wrap}',
      '.utb-chip{font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(127,127,127,.14)}',
      '.utb-foot{display:flex;align-items:center;gap:10px;padding:8px 14px;border-top:1px solid rgba(127,127,127,.18);font-size:11px;opacity:.72;flex-wrap:wrap}',
      '.utb-err{color:#b23b3b}',
      '.utb-entry{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:1px solid rgba(127,127,127,.32);border-radius:8px;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1}',
      '.utb-entry[aria-pressed="true"]{color:#2f6fed;border-color:rgba(47,111,237,.55)}',
      '@media (max-width:860px){.utb-body{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    ].join('')

    function ensureStyle() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }

    async function fetchState(cursor) {
      const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : ''
      const response = await fetch(API + '/state' + query, { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error('state ' + response.status)
      return await response.json()
    }

    function planProgress(plan) {
      if (!plan || !plan.ok) return null
      const total = Number(plan.tasksTotal) || 0
      const done = Number(plan.tasksDone) || 0
      return { total, done, percent: total > 0 ? Math.round((done / total) * 100) : 0 }
    }

    function Card({ card, t }) {
      const progress = planProgress(card.plan)
      return h('div', { className: 'utb-card' },
        h('div', { className: 'utb-card-top' },
          h('span', { className: 'utb-code' }, card.code || ''),
          h('span', { className: 'utb-chip' }, t('card.source.' + (card.source || 'manual'))),
          card.revision ? h('span', { style: { marginLeft: 'auto' } }, 'r' + card.revision) : null,
        ),
        h('div', { className: 'utb-card-title' }, card.title || ''),
        progress
          ? h('div', null,
              h('div', { className: 'utb-bar', title: t('card.planProgress') },
                h('div', { className: 'utb-bar-fill', style: { width: progress.percent + '%' } })),
              h('div', { className: 'utb-meta' },
                h('span', null, progress.done + '/' + progress.total),
                card.plan.currentPhase ? h('span', null, '· ' + card.plan.currentPhase) : null,
              ),
            )
          : h('div', { className: 'utb-meta' }, h('span', null, t('card.noPlan'))),
        card.sessionPercent === null || card.sessionPercent === undefined
          ? null
          : h('div', { className: 'utb-meta' }, h('span', { className: 'utb-chip' }, t('card.sessions') + ' ' + card.sessionPercent + '%')),
      )
    }

    function Column({ stage, cards, t }) {
      return h('div', { className: 'utb-col' },
        h('div', { className: 'utb-col-head' },
          h('span', null, t('zone.' + stage)),
          h('span', { className: 'utb-col-count' }, String(cards.length)),
        ),
        h('div', { className: 'utb-col-body' },
          cards.length === 0
            ? h('div', { className: 'utb-empty' }, t('page.empty'))
            : cards.map(card => h(Card, { key: card.id, card, t })),
        ),
      )
    }

    function Board({ t }) {
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [offline, setOffline] = useState(false)
      const [scanning, setScanning] = useState(false)
      const cursorRef = useRef(0)
      const pollRef = useRef(null)

      const applyState = useCallback((next) => {
        if (!next || !next.ok) return
        cursorRef.current = Number(next.cursor) || cursorRef.current
        setState(next)
        setError(null)
      }, [])

      const load = useCallback(async () => {
        try {
          applyState(await fetchState(cursorRef.current))
          setOffline(false)
        } catch (failure) {
          setError(String((failure && failure.message) || failure))
        }
      }, [applyState])

      useEffect(() => { load() }, [load])

      useEffect(() => {
        if (typeof EventSource === 'undefined') {
          setOffline(true)
          return undefined
        }
        const source = new EventSource(API + '/stream')
        const onSnapshot = (event) => {
          try {
            applyState(JSON.parse(event.data))
            setOffline(false)
          } catch {
            // A malformed frame is dropped; the next frame or poll wins.
          }
        }
        source.addEventListener('snapshot', onSnapshot)
        source.onopen = () => {
          setOffline(false)
          if (pollRef.current) {
            clearInterval(pollRef.current)
            pollRef.current = null
          }
        }
        source.onerror = () => {
          setOffline(true)
          if (!pollRef.current) pollRef.current = setInterval(load, POLL_MS)
        }
        return () => {
          source.removeEventListener('snapshot', onSnapshot)
          source.close()
          if (pollRef.current) {
            clearInterval(pollRef.current)
            pollRef.current = null
          }
        }
      }, [applyState, load])

      const scan = useCallback(async () => {
        setScanning(true)
        try {
          const response = await fetch(API + '/scan', { method: 'POST' })
          const body = await response.json()
          if (body && body.ok === false) setError(body.summary && body.summary.message ? body.summary.message : 'scan failed')
          else await load()
        } catch (failure) {
          setError(String((failure && failure.message) || failure))
        } finally {
          setScanning(false)
        }
      }, [load])

      const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
      const byStage = {}
      for (const stage of STAGES) byStage[stage] = []
      for (const card of tasks) {
        if (!byStage[card.stage]) byStage[card.stage] = []
        byStage[card.stage].push(card)
      }
      const sqliteOk = !state || !state.capability || !state.capability.sqlite || state.capability.sqlite.ok !== false
      const anchorMode = state && state.capability && state.capability.anchor ? state.capability.anchor.mode : 'absent'
      const plansFound = state && state.plans && Array.isArray(state.plans.plans) ? state.plans.plans.length : null

      return h('div', { className: 'utb-root', style: { display: 'contents' } },
        h('div', { className: 'utb-head' },
          h('div', null,
            h('div', { className: 'utb-title' }, t('page.title')),
            h('div', { className: 'utb-sub' }, t('page.subtitle')),
          ),
          h('div', { className: 'utb-spacer' }),
          h('span', { className: 'utb-badge ' + (offline ? 'off' : 'on') }, offline ? t('page.offline') : t('page.online')),
          sqliteOk ? null : h('span', { className: 'utb-badge off' }, t('page.capability.sqliteMissing')),
          anchorMode === 'absent' ? h('span', { className: 'utb-badge off' }, t('page.capability.anchorMissing')) : null,
          plansFound === null ? null : h('span', { className: 'utb-badge' }, t('page.plansFound') + ' ' + plansFound),
          h('button', { type: 'button', className: 'utb-btn', onClick: scan, disabled: scanning }, scanning ? t('page.scanning') : t('page.scan')),
          h('button', { type: 'button', className: 'utb-btn', onClick: load }, t('page.refresh')),
          h('button', { type: 'button', className: 'utb-btn', onClick: () => setBoardOpen(false) }, t('page.close')),
        ),
        state === null
          ? h('div', { className: 'utb-body' }, h('div', { className: 'utb-empty' }, t('page.loading')))
          : h('div', { className: 'utb-body' }, STAGES.map(stage => h(Column, { key: stage, stage, cards: byStage[stage] || [], t }))),
        h('div', { className: 'utb-foot' },
          h('span', null, t('page.revision') + ' ' + (state ? state.viewRev : 0)),
          state && state.cursor ? h('span', null, 'cursor ' + state.cursor) : null,
          error ? h('span', { className: 'utb-err' }, error) : null,
        ),
      )
    }

    function Page() {
      const open = useBoardOpen()
      useEffect(() => {
        if (!open || typeof window === 'undefined') return undefined
        const onKey = (event) => {
          if (event && event.key === 'Escape') setBoardOpen(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])
      if (!open) return null
      return h('div', {
        className: 'utb-overlay',
        onClick: (event) => {
          if (event.target === event.currentTarget) setBoardOpen(false)
        },
      }, h('div', { className: 'utb-panel' }, h(Board, { t: translate })))
    }

    function FooterEntry() {
      const open = useBoardOpen()
      return h('button', {
        type: 'button',
        className: 'utb-entry',
        title: translate('entry.title'),
        'aria-label': translate('entry.title'),
        'aria-pressed': open ? 'true' : 'false',
        onClick: () => setBoardOpen(!open),
      }, h('span', { 'aria-hidden': 'true' }, '\u25a4'))
    }

    /* Render seam for test/client-materialize.test.mjs: the host ignores extra
       module keys, and these let the suite assert real element trees without a
       DOM renderer. */
    const __test = {
      Board, Column, Card, Page, FooterEntry, planProgress, fetchState, LOCALES, STAGES,
      isOpen: () => boardOpen,
      setBoardOpen,
    }

    return {
      inject: ['slots', 'locale'],
      __test,
      apply(ctx) {
        const safeEffect = (label, register) => ctx.effect(() => {
          try {
            return register()
          } catch (error) {
            console.warn('[union-taskboard] ' + label + ' 注册失败', error)
            return () => {}
          }
        }, 'union-taskboard: ' + label)

        safeEffect('locale', () => ctx.locale.register(NS, LOCALES))
        const t = ctx.locale.bind(NS)
        translate = (key) => {
          try {
            const value = t(key)
            return value === undefined || value === null ? key : value
          } catch {
            return key
          }
        }
        ensureStyle()

        safeEffect('page', () => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'union-taskboard.page',
          order: 40,
          locale: NS,
        }, Page)))

        safeEffect('navigation', () => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'union-taskboard.navigation',
          order: 40,
          label: () => translate('entry.title'),
          locale: NS,
        }, FooterEntry)))
      },
    }
  },
})
