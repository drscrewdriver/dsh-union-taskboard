window.__ModuleLoader__.load({
  id: 'dsh-union-taskboard',
  factory(require) {
    const React = require('react'), h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    const NS = 'unionTaskboard', API = '/union-taskboard', STYLE_ID = 'dsh-union-taskboard-style'
    const STAGES = ['requirements', 'plan', 'execution', 'parked', 'done']
    const POLL_MS = 5000
    /* 插件页入口：导航行 id / main key / 面板 id 同值；order 8 落在官方「插件」(0) 与「自动化任务」(10) 之间。 */
    const PANEL_ID = 'union-taskboard', ENTRY_ORDER = 8
    const PANEL_SEAT = 'sidebar.panellist'
    const MAIN_SEAT = 'main'
    /* Dictionaries mirror locale/*.json ; test/locale.test.mjs fails when they drift. */
    const LOCALES = {
      zh: {
        "entry.title": "大任务板", "page.title": "大任务板", "page.subtitle": "概念 → 需求 → 计划 → 执行 → 完成", "page.close": "关闭", "page.refresh": "刷新", "page.scan": "重新扫描计划目录", "page.scanning": "扫描中…", "page.offline": "离线（SSE 断开，5s 轮询）", "page.online": "实时", "page.loading": "加载中…", "page.empty": "暂无卡片", "page.revision": "视图版本", "page.capability.sqliteMissing": "SQLite 不可用：账本降级",
        "page.capability.anchorMissing": "未检测到 progress-union：会话子进度不可用", "page.plansFound": "已发现计划", "zone.parked": "搁置区", "zone.parkedHint": "搁置：本轮不推进，会话在跑时仍显示在执行区", "zone.requirements": "需求区", "zone.plan": "计划区", "zone.execution": "执行区", "zone.done": "完成区", "card.planProgress": "计划进度", "card.currentPhase": "当前阶段", "card.noPlan": "无计划文件", "card.sessions": "会话", "card.archived": "已归档", "card.tasks": "任务", "card.checklist": "清单",
        "archive.folder": "归档", "archive.card": "归档此卡", "archive.restore": "取消归档", "card.source.plan": "导入", "card.source.manual": "手工", "card.source.model": "模型", "card.next": "下一步", "card.updated": "更新于", "card.bindings": "绑定", "detail.objective": "目标", "detail.requirements": "需求", "detail.acceptance": "验收", "detail.plan": "计划目录", "detail.noPlan": "不绑定计划", "detail.sessions": "会话绑定",
        "detail.none": "暂无", "detail.bind": "绑定", "detail.unbind": "解绑", "detail.timeline": "事件时间线", "detail.save": "保存", "detail.confirm": "验收备注（人工覆盖 checklist 时填依据）", "detail.accept": "人工验收 → 完成区", "toast.reminder": "提醒：", "detail.saved": "已保存", "toast.rejected": "被拒绝：", "toast.notAdjacent": "只能拖到相邻的下一区", "card.state.running": "运行中", "card.state.stale": "停滞", "card.state.offline": "离线", "card.state.finished": "已完成", "sort.label": "排序", "sort.seqAsc": "编号 ↑", "sort.seqDesc": "编号 ↓",
        "sort.updatedAsc": "更新时间 ↑", "sort.updatedDesc": "更新时间 ↓", "sort.titleAsc": "名称 ↑", "sort.titleDesc": "名称 ↓", "running.label": "运行中会话", "exec.title": "执行中会话", "exec.todos": "待办", "exec.eta": "预计", "exec.bound": "已绑定", "exec.unbound": "未绑定", "exec.plan": "计划", "exec.none": "无目标", "exec.copyHint": "点击复制完整会话 ID", "exec.planName": "计划", "exec.noPlan": "未绑定计划", "exec.copyId": "复制 ID", "exec.stalled": "停滞", "exec.stalledHint": "这些会话已停止推进但没跑完，点开查看最后一步", "exec.copied": "已复制", "exec.doing": "进行中", "exec.blocked": "阻塞", "exec.card": "卡片",
        "exec.ask": "等你回答", "exec.askCount": "{n} 个在等你回答", "exec.askHint": "该会话挂在 ask_user_question 上，回答后才会继续", "card.ask": "等你回答", "card.askHint": "有绑定会话正在等你回答", "toast.sessionOpenFallback": "无法在当前窗口打开会话，已复制 sessionId",
      },
      en: {
        "entry.title": "Task board", "page.title": "Task board", "page.subtitle": "Concept → Requirements → Plan → Execution → Done", "page.close": "Close", "page.refresh": "Refresh", "page.scan": "Rescan plan directories", "page.scanning": "Scanning…", "page.offline": "Offline (SSE down, 5s polling)", "page.online": "Live", "page.loading": "Loading…", "page.empty": "No cards yet",
        "page.revision": "View revision", "page.capability.sqliteMissing": "SQLite unavailable: ledger degraded", "page.capability.anchorMissing": "progress-union not detected: session sub-progress unavailable", "page.plansFound": "Plans found", "zone.parked": "Parked", "zone.parkedHint": "Parked: not moving this round; shown in Execution while its session runs", "zone.requirements": "Requirements", "zone.plan": "Plan", "zone.execution": "Execution", "zone.done": "Done",
        "card.planProgress": "Plan progress", "card.currentPhase": "Current phase", "card.noPlan": "No plan file", "card.sessions": "Sessions", "card.archived": "Archived", "card.tasks": "Tasks", "card.checklist": "Checklist", "archive.folder": "Archive", "archive.card": "Archive this card", "archive.restore": "Unarchive", "card.source.plan": "Imported", "card.source.manual": "Manual",
        "card.source.model": "Model", "card.next": "Next", "card.updated": "Updated", "card.bindings": "Bindings", "detail.objective": "Objective", "detail.requirements": "Requirements", "detail.acceptance": "Acceptance", "detail.plan": "Plan directory", "detail.noPlan": "No plan", "detail.sessions": "Session bindings", "detail.none": "None yet", "detail.bind": "Bind", "detail.unbind": "Unbind",
        "detail.timeline": "Event timeline", "detail.save": "Save", "detail.confirm": "Acceptance note (needed to override the checklist)", "detail.accept": "Accept as done", "toast.reminder": "Note:", "detail.saved": "Saved", "toast.rejected": "Rejected:", "toast.notAdjacent": "only the next adjacent zone accepts a drop", "card.state.running": "Running", "card.state.stale": "Stale", "card.state.offline": "Offline", "card.state.finished": "Finished", "sort.label": "Sort", "sort.seqAsc": "Sequence ↑",
        "sort.seqDesc": "Sequence ↓", "sort.updatedAsc": "Updated ↑", "sort.updatedDesc": "Updated ↓", "sort.titleAsc": "Name ↑", "sort.titleDesc": "Name ↓", "running.label": "Running sessions", "exec.title": "Live sessions", "exec.todos": "Todos", "exec.eta": "ETA", "exec.bound": "Bound", "exec.unbound": "Unbound", "exec.plan": "Plan", "exec.none": "No objective", "exec.copyHint": "Click to copy the full session id", "exec.planName": "Plan", "exec.noPlan": "No plan bound", "exec.copyId": "Copy id", "exec.stalled": "Stalled", "exec.stalledHint": "These sessions stopped without finishing; expand to see the last step", "exec.copied": "Copied", "exec.doing": "Doing", "exec.blocked": "Blocked", "exec.card": "Card",
        "exec.ask": "Waiting for you", "exec.askCount": "{n} waiting for you", "exec.askHint": "The session is blocked on a question; answering resumes it", "card.ask": "Waiting for you", "card.askHint": "A bound session is waiting for your answer", "toast.sessionOpenFallback": "Could not open the session here; sessionId copied",
      },
    }
    /* 宿主 ctx：双击打开会话需要它，模块加载时还没有，只能等 apply 拿到。 */
    let hostCtx = null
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
      '.utb-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:stretch;justify-content:center;background:rgba(8,10,14,.55);backdrop-filter:blur(2px)}.utb-panel{display:flex;flex-direction:column;width:min(1200px,96vw);height:min(860px,92vh);margin:auto;background:var(--dsw-alias-surface,#fff);color:var(--dsw-alias-text,#1c1f24);border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.28);overflow:hidden;position:relative}.utb-head{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid rgba(127,127,127,.22);flex-wrap:wrap}.utb-title{font-size:15px;font-weight:650}.utb-sub{font-size:12px;opacity:.62}.utb-spacer{flex:1}.utb-btn{font:inherit;font-size:12px;padding:5px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer}.utb-btn[disabled]{opacity:.5;cursor:default}.utb-badge{font-size:11px;padding:3px 8px;border-radius:999px;border:1px solid rgba(127,127,127,.3)}.utb-badge.on{color:#0a7f4b;border-color:rgba(10,127,75,.5)}.utb-badge.off{color:#a55200;border-color:rgba(165,82,0,.5)}.utb-body{flex:1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;padding:12px;overflow:auto}.utb-col{display:flex;flex-direction:column;min-width:0;background:rgba(127,127,127,.06);border-radius:10px;overflow:hidden}.utb-col-head{display:flex;align-items:center;gap:6px;padding:9px 10px;font-size:12px;font-weight:600;border-bottom:1px solid rgba(127,127,127,.16)}.utb-col-count{margin-left:auto;font-weight:500;opacity:.6}.utb-col-body{flex:1;display:flex;flex-direction:column;gap:8px;padding:8px;overflow:auto;min-height:64px;scrollbar-width:none}.utb-col-scroll{position:relative;display:flex;flex:1;min-height:0}.utb-rail{position:absolute;top:4px;right:3px;bottom:4px;width:8px;border-radius:999px;opacity:0;transition:opacity .15s ease;touch-action:none}.utb-col-scroll:hover .utb-rail[data-visible="true"]{opacity:1}.utb-rail[data-visible="false"]{display:none}.utb-rail-thumb{position:absolute;left:1px;right:1px;border-radius:999px;background:rgba(127,127,127,.5);cursor:grab}.utb-sort{display:inline-flex;align-items:center;gap:6px}.utb-select{font:inherit;font-size:12px;padding:4px 8px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit}.utb-empty{font-size:11px;opacity:.5;padding:6px 4px}.utb-card{background:var(--dsw-alias-surface,#fff);border:1px solid rgba(127,127,127,.2);border-radius:9px;padding:9px;display:flex;flex-direction:column;gap:6px}.utb-card-top{display:flex;align-items:center;gap:6px;font-size:10px;opacity:.7}.utb-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.utb-card-title{font-size:12.5px;line-height:1.35;font-weight:560;word-break:break-word}.utb-bar{height:5px;border-radius:999px;background:rgba(127,127,127,.24);overflow:hidden}.utb-bar-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#22c55e)}.utb-meta{display:flex;align-items:center;gap:6px;font-size:10.5px;opacity:.72;flex-wrap:wrap}.utb-chip{font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(127,127,127,.14)}.utb-foot{display:flex;align-items:center;gap:10px;padding:8px 14px;border-top:1px solid rgba(127,127,127,.18);font-size:11px;opacity:.72;flex-wrap:wrap}.utb-err{color:#b23b3b}.utb-entry{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:1px solid rgba(127,127,127,.32);border-radius:8px;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1}.utb-page{display:flex;flex-direction:column;width:100%;height:100%;min-height:0}.utb-page-panel{flex:1 1 auto;width:100%;max-width:none;height:100%;max-height:none;margin:0;border-radius:0;box-shadow:none;background:transparent}.utb-entry[aria-pressed="true"]{color:#2f6fed;border-color:rgba(47,111,237,.55)}.utb-card[data-dragging="true"]{opacity:.55}.utb-col[data-drop="advance"]{outline:2px dashed rgba(47,111,237,.55);outline-offset:-2px}.utb-col[data-drop="skip"]{outline:2px dashed rgba(34,197,94,.6);outline-offset:-2px}.utb-col-archived{font-size:10px;padding:2px 6px;margin-left:6px;opacity:.8}.utb-archived-group{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding-top:6px;border-top:1px dashed rgba(127,127,127,.35)}.utb-card[data-archived="true"]{opacity:.72}.utb-btn-xs{font-size:10px;padding:2px 7px;border-radius:6px}.utb-lane{display:flex;flex-direction:column;gap:6px;margin-bottom:6px;padding-bottom:6px;border-bottom:1px dashed rgba(127,127,127,.35)}.utb-lane-head{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;opacity:.8}.utb-lane-row{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:8px;background:rgba(34,197,94,.08);border:1px solid rgba(34,197,94,.25)}.utb-lane-top{display:flex;align-items:center;gap:6px;font-size:10.5px}.utb-lane-sub{display:flex;align-items:center;gap:6px;font-size:10px;opacity:.72;flex-wrap:wrap}.utb-lane-obj{font-size:11.5px;font-weight:600;line-height:1.35;word-break:break-word}.utb-lane-step{display:flex;align-items:flex-start;gap:5px;font-size:10.5px;line-height:1.4;opacity:.86;word-break:break-word}.utb-lane-step>.utb-chip{flex:0 0 auto;margin-top:1px}.utb-chip-mute{opacity:.55}.utb-root{display:contents}.utb-copy{display:inline-flex;align-items:center;gap:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;max-width:100%}.utb-copy-btn{font:inherit;font-size:10.5px;padding:1px 5px;border-radius:5px;border:1px solid rgba(127,127,127,.28);background:rgba(127,127,127,.1);color:inherit;cursor:pointer;line-height:1.4}.utb-copy-btn:hover{border-color:rgba(47,111,237,.5);color:#2f6fed}.utb-copy-btn[data-copied="true"]{border-color:rgba(10,127,75,.5);color:#0a7f4b}.utb-lane-plan{max-width:100%;white-space:normal;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.utb-ask{display:flex;align-items:center;gap:6px;padding:4px 7px;border-radius:7px;background:rgba(217,131,36,.13);border-left:3px solid #d98324;font-size:10.5px;line-height:1.35;word-break:break-word}.utb-ask-dot{width:7px;height:7px;border-radius:50%;background:#d98324;flex:0 0 auto}.utb-ask-label{font-weight:600;flex:0 0 auto}.utb-ask-text{opacity:.9;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.utb-ask[data-kind="continued"]{background:rgba(176,138,74,.12);border-left-color:#b08a4a;opacity:.85}.utb-ask[data-kind="continued"] .utb-ask-dot{background:#b08a4a}.utb-ask[data-pulse="true"] .utb-ask-dot{animation:utb-ask-pulse 1.4s ease-in-out infinite}@keyframes utb-ask-pulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1.2)}}.utb-ask-chip{background:rgba(217,131,36,.18);border:1px solid rgba(217,131,36,.55);color:#8a5a10}.utb-lane-row[data-ask-kind]{border-color:rgba(217,131,36,.55)}.utb-lane-detail{display:flex;flex-direction:column;gap:3px;padding:5px 6px;border-radius:7px;background:rgba(127,127,127,.1)}.utb-stalled{display:flex;flex-direction:column;gap:5px;margin-top:2px;padding-top:5px;border-top:1px dashed rgba(234,179,8,.4)}.utb-stalled-head{display:flex;align-items:center;gap:6px;width:100%;font:inherit;font-size:11px;font-weight:600;padding:4px 6px;border-radius:7px;border:1px solid rgba(234,179,8,.35);background:rgba(234,179,8,.1);color:inherit;cursor:pointer}.utb-stalled-head:hover{background:rgba(234,179,8,.18)}.utb-detail-plan{font-size:11.5px}.utb-detail-sessions{display:flex;flex-direction:column;gap:4px;font-size:11.5px}.utb-detail-timeline{font-size:11px}.utb-detail-confirm textarea{border-color:rgba(234,179,8,.45)}.utb-detail-save{font-weight:600}.utb-detail-accept{border-color:rgba(10,127,75,.55);color:#0a7f4b;font-weight:600}.utb-lane-row[data-state="stale"]{background:rgba(234,179,8,.1);border-color:rgba(234,179,8,.3)}.utb-lane-row[data-state="finished"]{background:rgba(127,127,127,.1);border-color:rgba(127,127,127,.3)}.utb-running{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.utb-running-chip{background:rgba(34,197,94,.16)}.utb-toast[data-tone="reminder"]{background:#132b1e;color:#c9f5da;border-color:rgba(10,127,75,.6)}.utb-toast{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);max-width:min(680px,90%);padding:9px 12px;border-radius:10px;background:#2b1d1d;color:#ffd9d4;border:1px solid rgba(178,59,59,.6);font-size:12px;z-index:3}.utb-detail{position:absolute;inset:0;display:flex;background:rgba(8,10,14,.35);z-index:2}.utb-drawer{margin-left:auto;width:min(520px,100%);height:100%;overflow:auto;background:var(--dsw-alias-surface,#fff);border-left:1px solid rgba(127,127,127,.25);padding:14px;display:flex;flex-direction:column;gap:12px}.utb-drawer-head{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600}.utb-field{display:flex;flex-direction:column;gap:4px;font-size:11.5px}.utb-field textarea,.utb-field select{font:inherit;font-size:12px;padding:6px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit}.utb-timeline{display:flex;flex-direction:column;gap:4px;font-size:11px;max-height:180px;overflow:auto}.utb-timeline-row{display:flex;gap:8px;opacity:.82}@media (max-width:860px){.utb-body{grid-template-columns:repeat(2,minmax(0,1fr))}}',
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
    /* `percent` is tasks.md, `checkPercent` is checklist.md; the done gate reads both. */
    function planProgress(plan) {
      if (!plan || !plan.ok) return null
      const total = Number(plan.tasksTotal) || 0, done = Number(plan.tasksDone) || 0
      const chkTotal = Number(plan.checklistTotal) || 0, chkDone = Number(plan.checklistDone) || 0
      const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
      return { total, done, percent: share(done, total), chkTotal, chkDone, checkPercent: share(chkDone, chkTotal) }
    }
    /** Archive window in days, mirrored from the host config for the UI copy. */
    const ARCHIVE_DAYS = 30
    /* Global sort: client-side only; `seq` is the server order, ties fall back to it. */
    const SORT_KEY = 'dsh-union-taskboard:sort:v1', SORT_MODES = ['seq', 'updated', 'title']
    const SORT_OPTIONS = [
      { value: 'seq:asc', key: 'sort.seqAsc' }, { value: 'seq:desc', key: 'sort.seqDesc' },
      { value: 'updated:desc', key: 'sort.updatedDesc' }, { value: 'updated:asc', key: 'sort.updatedAsc' },
      { value: 'title:asc', key: 'sort.titleAsc' }, { value: 'title:desc', key: 'sort.titleDesc' },
    ]
    function sortCards(cards, mode, dir) {
      const list = Array.isArray(cards) ? cards.slice() : []
      const key = SORT_MODES.indexOf(mode) >= 0 ? mode : 'seq', sign = dir === 'desc' ? -1 : 1
      const seqOf = (card) => Number(card && card.seq) || 0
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
    function readSort() {
      const fallback = { mode: 'seq', dir: 'asc' }
      try {
        if (typeof localStorage === 'undefined' || !localStorage) return fallback
        const raw = localStorage.getItem(SORT_KEY)
        if (!raw) return fallback
        const parsed = JSON.parse(raw)
        const mode = parsed && SORT_MODES.indexOf(parsed.mode) >= 0 ? parsed.mode : 'seq'
        return { mode, dir: parsed && parsed.dir === 'desc' ? 'desc' : 'asc' }
      } catch { return fallback }
    }
    function writeSort(next) {
      const mode = next && SORT_MODES.indexOf(next.mode) >= 0 ? next.mode : 'seq', dir = next && next.dir === 'desc' ? 'desc' : 'asc'
      try {
        if (typeof localStorage === 'undefined' || !localStorage) return { mode, dir }
        localStorage.setItem(SORT_KEY, JSON.stringify({ mode, dir }))
      } catch {
        // Private mode / quota: the in-memory choice still applies this session.
      }
      return { mode, dir }
    }
    function parseSort(value) {
      const [mode, dir] = String(value || '').split(':')
      return writeSort({ mode, dir })
    }
    /* Scroll rail: pure geometry, one `transform` on the thumb, never a re-render. */
    const RAIL_MIN_THUMB = 24
    const num = (v) => Math.max(0, Number(v) || 0)
    function railGeometry(input) {
      const viewport = num(input && input.viewport), content = num(input && input.content)
      const minThumb = Math.max(1, Number(input && input.thumbMin) || RAIL_MIN_THUMB)
      if (!(content > viewport) || viewport <= 0) return { visible: false, trackHeight: viewport, thumbHeight: viewport, ratio: viewport > 0 ? 1 : 0 }
      const ratio = viewport / content
      return { visible: true, trackHeight: viewport, thumbHeight: Math.min(viewport, Math.max(minThumb, Math.round(viewport * ratio))), ratio }
    }
    function railScrollFromPointer(input) {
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
    function paintThumb(node, thumb, geo) {
      if (!node || !thumb || !geo || !geo.visible) return
      const maxScroll = Math.max(0, (node.scrollHeight || 0) - (node.clientHeight || 0)), travel = Math.max(0, geo.trackHeight - geo.thumbHeight)
      const top = maxScroll > 0 && travel > 0 ? Math.round((node.scrollTop / maxScroll) * travel) : 0
      thumb.style.transform = 'translateY(' + top + 'px)'
    }
    /* Forward flow: `parked` is a side branch — finishing never requires parking first. */
    const FLOW = ['requirements', 'plan', 'execution', 'done']
    const canAdvance = (fromStage, toStage) => {
      const from = FLOW.indexOf(String(fromStage || ''))
      const to = FLOW.indexOf(String(toStage || ''))
      /* 任意区可拖入搁置；搁置只可拖回执行区。 */
      if (toStage === 'parked') return fromStage !== 'done'
      if (fromStage === 'parked') return toStage === 'execution'
      return from >= 0 && to === from + 1
    }
    /* R4: a plan card ≥85% ticked may be dragged straight to `done`; the server re-checks. */
    function canSkipToDone(card) {
      if (!card || card.stage !== 'plan') return false
      const progress = planProgress(card.plan)
      return Boolean(progress && progress.percent >= 85)
    }
    async function submitWrite(body) {
      const response = await fetch(API + '/task', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) })
      let parsed = null
      try { parsed = await response.json() } catch { parsed = null }
      return parsed && typeof parsed === 'object' ? parsed : { ok: false, error: { code: 'BAD_RESPONSE', message: 'HTTP ' + response.status } }
    }
    async function attemptMove(input) {
      const card = input && input.card ? input.card : {}
      const toStage = input ? input.toStage : ''
      const fromStage = card.stage
      const call = (input && input.submit) || submitWrite
      if (!toStage || fromStage === toStage) return { ok: true, noop: true, missing: [] }
      if (STAGES.indexOf(toStage) < STAGES.indexOf(fromStage)) {
        return { ok: false, code: 'STAGE_BACKWARD', missing: [{ field: 'stage', why: '不能拖回上一区' }] }
      }
      if (!canAdvance(fromStage, toStage) && !(toStage === 'done' && canSkipToDone(card))) {
        return { ok: false, code: 'STAGE_SKIP', missing: [{ field: 'stage', why: '只能拖到相邻的下一区，或拖进/拖出搁置区' }] }
      }
      /* 离开搁置区 = 续跑而非重开：宿主会绑回会话并报告能否真的下发。 */
      const resume = fromStage === 'parked' && toStage === 'execution'
      let body
      try {
        body = await call({
          action: 'stage', id: card.id, to: toStage,
          actor: (input && input.actor) || 'user',
          ...(resume ? { resume: true } : {}),
          confirm: (input && input.confirm) || '', force: (input && input.force) === true,
        })
      } catch (error) {
        return { ok: false, code: 'NETWORK', missing: [], message: String((error && error.message) || error) }
      }
      if (body && body.ok) return { ok: true, body, missing: [] }
      const missing = (body && Array.isArray(body.missing) ? body.missing : null)
        || (body && body.error && Array.isArray(body.error.missing) ? body.error.missing : [])
        || []
      return { ok: false, code: (body && body.error && body.error.code) || (body && body.code) || 'WRITE_FAILED', missing, body }
    }
    function missingText(missing, t) {
      const parts = (Array.isArray(missing) ? missing : []).filter(Boolean).map((item) => {
        const why = item.why || item.message || '', field = item.field || item.code || ''
        return why ? field + ' ' + why : field
      })
      return parts.length === 0 ? t('toast.rejected') : t('toast.rejected') + ' ' + parts.join('；')
    }
    function Card({ card, t, onOpen, onDragStart, dragging, onArchive, onUnarchive }) {
      const progress = planProgress(card.plan)
      const bindings = Array.isArray(card.bindings) ? card.bindings : []
      const archived = Boolean(card.archived)
      return h('div', {
        className: 'utb-card', draggable: true,
        'data-archived': archived ? 'true' : undefined, 'data-dragging': dragging ? 'true' : undefined,
        onClick: onOpen ? () => onOpen(card) : undefined,
        onDragStart: (event) => {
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
        chipCard(card.sessionPercent, t('card.sessions'), 'card.sessionPercent'),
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
    const metaChip = (text) => h('div', { className: 'utb-meta' }, h('span', { className: 'utb-chip' }, text))
    const chipCard = (percent, label) => (percent === null || percent === undefined ? null : metaChip(label + ' ' + percent + '%'))
    /* The bar shows `tasks.md`; the chips show it next to the checklist, because
       the done gate needs the checklist complete even at 100% tasks. */
    function planBar(progress, card, t) {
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
          card.plan.currentPhase ? h('span', null, '· ' + card.plan.currentPhase) : null,
        ))
    }
    function archiveButton(card, archived, onArchive, onUnarchive, t) {
      return h('div', { className: 'utb-meta' }, h('button', {
        type: 'button', className: 'utb-btn utb-btn-xs', 'data-role': archived ? 'unarchive' : 'archive',
        onClick: (event) => {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
          const run = archived ? onUnarchive : onArchive
          if (run) run(card)
        },
      }, archived ? t('archive.restore') : t('archive.card')))
    }
    function RunningStrip({ running, t }) {
      const list = Array.isArray(running) ? running : []
      if (list.length === 0) return null
      const chips = list.map(session => h('span', { className: 'utb-chip utb-running-chip', key: session.sessionId, title: session.sessionId, 'data-percent': String(session.percent) }, shortId(session.sessionId) + ' ' + session.percent + '%'))
      return h('div', { className: 'utb-running', 'data-count': String(list.length) }, h('span', { className: 'utb-sub' }, t('running.label')), chips)
    }
    /* 宿主服务软读：未 inject 的服务不能硬读 ctx[name]，代理层会抛错且被吞掉。 */
    function probeService(ctx, name) {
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
    function openHostSession(sessionId) {
      const id = String(sessionId || '')
      if (!id) return false
      try {
        const workspace = probeService(hostCtx, 'uiWorkspace')
        if (workspace && typeof workspace.openSession === 'function') { workspace.openSession(id); return true }
        const sessions = probeService(hostCtx, 'sessions')
        if (sessions && typeof sessions.retain === 'function') return false
        if (sessions && typeof sessions.open === 'function') { sessions.open(id); return true }
        if (typeof window !== 'undefined' && typeof window.__dshSessionsOpen === 'function') { window.__dshSessionsOpen(id); return true }
        if (typeof location !== 'undefined' && location) { location.hash = '#/session/' + encodeURIComponent(id); return true }
        return false
      } catch { return false }
    }
    const shortId = (sessionId) => { const text = String(sessionId || ''); return text.length > 8 ? text.slice(-8) : text }
    /* Live lane: one row per plan-carrying or card-bound session; a step's task code becomes a chip. */
    const splitStep = text => {
      const m = /^([A-Za-z]{1,4}[-_]?\d+[A-Za-z0-9_.-]*)\s*[:：]?\s+/.exec(String(text || ''))
      return m ? { code: m[1], rest: String(text).slice(m[0].length) } : { code: '', rest: String(text || '') }
    }
    /* 60 字符封顶：题目可能一整段，道行只放首句，全文进 title。 */
    const askText = (text) => { const value = String(text || ''); return value.length > 60 ? value.slice(0, 58) + '…' : value }
    /* 与左侧栏黄标同源同义：open 才脉动，continued（超时仍可答）只弱化。 */
    const askStrip = (item, t) => (item.ask
      ? h('div', {
        className: 'utb-ask', 'data-ask-kind': item.ask.kind, 'data-ask-count': String(item.ask.count || 1),
        'data-pulse': item.ask.kind === 'open' ? 'true' : undefined,
        title: item.ask.question || t('exec.askHint'),
      },
        h('span', { className: 'utb-ask-dot', 'aria-hidden': 'true' }), h('span', { className: 'utb-ask-label' }, t('exec.ask')),
        item.ask.count > 1 ? h('span', { className: 'utb-chip utb-ask-chip' }, String(item.ask.count)) : null,
        h('span', { className: 'utb-ask-text' }, askText(item.ask.question)))
      : null)
    const laneMeta = (item, t) => [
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
    function copyText(text) {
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
    function LaneRow({ item, open, onToggle, copied, onCopy, onOpenSession, t }) {
      const step = splitStep(item.step)
      const head = h('button', {
        type: 'button', className: 'utb-code utb-copy utb-copy-btn', title: t('exec.copyHint'),
        'aria-label': t('exec.copyId'), 'data-copied': copied === item.sessionId ? 'true' : 'false',
        onClick: (event) => {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
          onCopy(item.sessionId)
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
    function useLaneRows() {
      const [openId, setOpenId] = useState(null), [copied, setCopied] = useState('')
      return {
        openId, copied,
        toggle: (id) => setOpenId(openId === id ? null : id),
        copy: (id) => copyText(id).then(ok => setCopied(ok ? id : '')),
      }
    }
    function LiveLane({ lane: rowsIn, onOpenSession, t }) {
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
    function StalledLane({ stalled: rowsIn, onOpenSession, t }) {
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
    /* Column = header + scroll body + rail; no overflow hides the rail. */
    function Column({ stage, cards, archivedCards, archivedOpen, onToggleArchived, t, onOpen, onDragStart, onDrop, dropTarget, onArchive, onUnarchive, lane, stalled, onOpenSession }) {
      const bodyRef = useRef(null), thumbRef = useRef(null), releaseRef = useRef(null)
      const [rail, setRail] = useState({ visible: false, trackHeight: 0, thumbHeight: 0, ratio: 0 })
      const dropKind = dropTarget === true ? 'advance' : dropTarget || undefined
      const measure = useCallback(() => {
        const node = bodyRef.current
        if (!node) return
        const next = railGeometry({ viewport: node.clientHeight, content: node.scrollHeight })
        setRail(previous => (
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
      const startDrag = useCallback((event, fromThumb) => {
        const node = bodyRef.current
        if (!node || !rail.visible) return
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        const rect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : { top: 0 }
        const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight)
        const travel = Math.max(0, rail.trackHeight - rail.thumbHeight)
        const thumbTop = maxScroll > 0 && travel > 0 ? (node.scrollTop / maxScroll) * travel : 0
        const pointerY = Number(event && event.clientY) || 0
        const grabOffset = fromThumb ? Math.max(0, pointerY - (rect.top + thumbTop)) : 0
        const move = (moveEvent) => {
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
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          if (releaseRef.current === up) releaseRef.current = null
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
        releaseRef.current = up
        move(event)
      }, [rail])
      return h('div', {
        className: 'utb-col', 'data-drop': dropKind,
        onDragOver: (event) => {
          if (!dropTarget || !event) return
          if (typeof event.preventDefault === 'function') event.preventDefault()
        },
        onDrop: (event) => {
          let id = ''
          try { id = event && event.dataTransfer ? event.dataTransfer.getData('text/plain') : '' } catch { id = '' }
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
            lane && lane.length > 0 ? h(LiveLane, { lane, onOpenSession, t }) : null,
            /* The stalled strip sits under the live list: same zone, quieter voice,
               collapsed until the human asks. */
            stage === 'execution' && stalled && stalled.length > 0 ? h(StalledLane, { stalled, onOpenSession, t }) : null,
            cards.length === 0
              ? (lane && lane.length > 0 ? null : h('div', { className: 'utb-empty' }, t('page.empty')))
              : cards.map(card => h(Card, { key: card.id, card, t, onOpen, onDragStart, onArchive, onUnarchive })),
            archivedCards && archivedCards.length > 0 && archivedOpen
              ? h('div', { className: 'utb-archived-group', 'data-zone': 'archived' }, archivedCards.map(card => h(Card, { key: card.id, card, t, onOpen, onDragStart, onArchive, onUnarchive })))
              : null,
          ),
          h('div', {
            className: 'utb-rail', 'data-visible': rail.visible ? 'true' : 'false', 'aria-hidden': 'true',
            onPointerDown: (event) => startDrag(event, false),
          }, h('div', {
            className: 'utb-rail-thumb', ref: thumbRef,
            style: { height: Math.max(0, rail.thumbHeight) + 'px' },
            onPointerDown: (event) => {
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
    function SortSelect({ sort, onChange, t }) {
      const mode = sort && SORT_MODES.indexOf(sort.mode) >= 0 ? sort.mode : 'seq'
      const value = mode + ':' + (sort && sort.dir === 'desc' ? 'desc' : 'asc')
      return h('label', { className: 'utb-sort' }, h('span', { className: 'utb-sub' }, t('sort.label')),
        h('select', {
          className: 'utb-select', value, 'aria-label': t('sort.label'),
          onChange: (event) => { if (onChange) onChange(event && event.target ? event.target.value : value) },
        }, SORT_OPTIONS.map(option => h('option', { key: option.value, value: option.value }, t(option.key)))))
    }
    /* Detail drawer: edit fields, pick a plan slug, bind sessions, read the timeline. */
    function Detail({ card, plans, sessions, events, t, onClose, onSave, onBind, onAccept }) {
      if (!card) return null
      const [form, setForm] = useState({ objective: card.objective || '', requirements: card.requirements || '', acceptance: card.acceptance || '', planSlug: card.planSlug || '' })
      const [note, setNote] = useState('')
      const planList = Array.isArray(plans) ? plans : [], sessionList = Array.isArray(sessions) ? sessions : [], timeline = Array.isArray(events) ? events : []
      const bindings = Array.isArray(card.bindings) ? card.bindings : []
      /* 人工验收要一个备注位：checklist 未满 90% 时，这条备注就是过闸的唯一凭据。 */
      const canAccept = card.stage === 'plan' || card.stage === 'execution'
      const update = (key) => (event) => setForm({ ...form, [key]: event && event.target ? event.target.value : '' })
      const field = (key) => h('label', { className: `utb-field utb-detail-${key}`, key },
        h('span', null, t('detail.' + key)),
        h('textarea', { name: key, rows: 3, value: form[key], onChange: update(key) }),
      )
      return h('div', { className: 'utb-detail', onClick: (event) => { if (event && event.target === event.currentTarget && onClose) onClose() } },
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
            h('textarea', { name: 'confirm', rows: 2, value: note, onChange: (event) => setNote(event && event.target ? event.target.value : '') }),
          ) : null,
        ),
      )
    }
    function Board({ t, onClose }) {
      const close = typeof onClose === 'function' ? onClose : () => setBoardOpen(false)
      const [state, setState] = useState(null), [error, setError] = useState(null), [offline, setOffline] = useState(false)
      const [scanning, setScanning] = useState(false), [dragging, setDragging] = useState(null)
      const [detailId, setDetailId] = useState(null), [toast, setToast] = useState(null)
      const [detailPlans, setDetailPlans] = useState([]), [detailSessions, setDetailSessions] = useState([]), [detailEvents, setDetailEvents] = useState([])
      const [sort, setSort] = useState(readSort), [archivedOpen, setArchivedOpen] = useState(false)
      const cursorRef = useRef(0), pollRef = useRef(null)
      const applyState = useCallback((next) => {
        if (!next || !next.ok) return
        cursorRef.current = Number(next.cursor) || cursorRef.current
        setState(next)
        setError(null)
      }, [])
      const load = useCallback(async () => {
        try { applyState(await fetchState(cursorRef.current)); setOffline(false) } catch (failure) { setError(String((failure && failure.message) || failure)) }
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
          if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
        }
        source.onerror = () => {
          setOffline(true)
          if (!pollRef.current) pollRef.current = setInterval(load, POLL_MS)
        }
        return () => {
          source.removeEventListener('snapshot', onSnapshot)
          source.close()
          if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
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
      const openDetail = useCallback(async (card) => {
        if (!card) return
        setToast(null)
        setDetailId(card.id)
        try {
          const [plansBody, sessionsBody, eventsBody] = await Promise.all([
            fetch(API + '/plans', { headers: { accept: 'application/json' } }).then(response => response.json()),
            fetch(API + '/sessions', { headers: { accept: 'application/json' } }).then(response => response.json()),
            fetch(API + '/events?since=0&limit=200', { headers: { accept: 'application/json' } }).then(response => response.json()),
          ])
          setDetailPlans(plansBody && Array.isArray(plansBody.plans) ? plansBody.plans : [])
          setDetailSessions(sessionsBody && Array.isArray(sessionsBody.sessions) ? sessionsBody.sessions : [])
          const all = eventsBody && Array.isArray(eventsBody.events) ? eventsBody.events : []
          setDetailEvents(all.filter(event => !event.taskId || event.taskId === card.id))
        } catch (failure) {
          setToast(String((failure && failure.message) || failure))
        }
      }, [])
      const saveDetail = useCallback(async (payload) => {
        try {
          const body = await submitWrite(payload)
          if (body && body.ok) {
            setToast(translate('detail.saved'))
            await load()
          } else {
            setToast(missingText(body && body.missing, translate))
          }
        } catch (failure) {
          setToast(String((failure && failure.message) || failure))
        }
      }, [load])
      const bindSession = useCallback(async (payload) => {
        try {
          const body = await submitWrite({
            action: payload.op === 'unbind' ? 'unbind' : 'bind', id: payload.id,
            sessionId: payload.sessionId, sessionTitle: payload.sessionId, actor: 'user',
          })
          if (body && body.ok) {
            setToast(null)
            await load()
          } else {
            setToast(missingText(body && body.missing, translate))
          }
        } catch (failure) {
          setToast(String((failure && failure.message) || failure))
        }
      }, [load])
      /* 过闸但带提醒（checklist 未满 100%）时用绿色提示，别把提醒画成拒绝。 */
      const notice = (result) => {
        const gate = result && result.body && result.body.gate
        const warnings = gate && Array.isArray(gate.warnings) ? gate.warnings : []
        setToast(warnings.length ? translate('toast.reminder') + ' ' + warnings.map(item => item.why).join('；') : null)
      }
      const handleDrop = useCallback(async (id, toStage) => {
        setDragging(null)
        const card = (state && Array.isArray(state.tasks) ? state.tasks : []).find(item => item.id === id)
        if (!card) return
        const result = await attemptMove({ card, toStage })
        if (result.ok) return (notice(result), load())
        const reason = result.code === 'STAGE_SKIP' || result.code === 'STAGE_BACKWARD'
          ? ' · ' + translate('toast.notAdjacent')
          : ''
        setToast(missingText(result.missing, translate) + reason)
      }, [state, load])
      const acceptCard = useCallback(async (card, note) => {
        const result = await attemptMove({ card, toStage: 'done', confirm: note })
        if (!result.ok) return setToast(missingText(result.missing, translate))
        notice(result)
        await load()
      }, [load])
      /* 打开失败不是「无反应」：复制 sessionId 再给一句说明，用户至少拿到了 id。 */
      const openSessionRow = useCallback((sessionId) => {
        if (openHostSession(sessionId)) return
        copyText(sessionId)
        setToast(translate('toast.sessionOpenFallback'))
      }, [])
      const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
      const dropKindFor = (stage) => (!dragging ? undefined : canAdvance(dragging.stage, stage) ? 'advance' : stage === 'done' && canSkipToDone(dragging) ? 'skip' : undefined)
      /* Archived cards are still `done` in the ledger; they leave the column body only. */
      const live = tasks.filter(card => !card.archived)
      const archivedDone = sortCards(tasks.filter(card => card.archived), sort.mode, sort.dir)
      /* 列归属由宿主决定（搁置卡会话在跑时归位执行区）；旧宿主无 stages 时回退 card.stage。 */
      const buckets = (state && state.stages) || {}, byStage = {}, placed = new Map()
      const relocated = new Set(Array.isArray(buckets.relocated) ? buckets.relocated : [])
      for (const stage of STAGES) { byStage[stage] = []; for (const item of (buckets.byStage && buckets.byStage[stage]) || []) placed.set(item.id, stage) }
      for (const card of live) {
        const stage = placed.get(card.id) || card.stage
        ;(byStage[stage] || (byStage[stage] = [])).push(relocated.has(card.id) ? { ...card, relocated: true } : card)
      }
      for (const stage of STAGES) byStage[stage] = sortCards(byStage[stage], sort.mode, sort.dir)
      const mutateArchive = useCallback(async (body) => {
        try {
          const response = await fetch(API + '/archive', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) })
          const result = await response.json()
          if (!result || !result.ok) return setToast(String((result && result.error && result.error.message) || 'archive failed'))
          setToast(null)
          await load()
        } catch (failure) {
          setToast(String((failure && failure.message) || failure))
        }
      }, [load])
      const archiveCard = useCallback((card) => mutateArchive({ op: 'archive', id: card.id }), [mutateArchive])
      const unarchiveCard = useCallback((card) => mutateArchive({ op: 'restore', id: card.id }), [mutateArchive])
      const sqliteOk = !state?.capability?.sqlite || state.capability.sqlite.ok !== false
      const anchorMode = state?.capability?.anchor ? state.capability.anchor.mode : 'absent'
      const plansFound = state && state.plans && Array.isArray(state.plans.plans) ? state.plans.plans.length : null
      const detailCard = detailId ? tasks.find(item => item.id === detailId) : null
      return h('div', { className: 'utb-root', style: { display: 'contents' } },
        h('div', { className: 'utb-head' },
          h('div', null,
            h('div', { className: 'utb-title' }, t('page.title')),
            h('div', { className: 'utb-sub' }, t('page.subtitle')),
          ),
          h('div', { className: 'utb-spacer' }),
          h(SortSelect, {
            sort, t,
            onChange: (value) => { const next = parseSort(value); setSort(next) },
          }),
          h('span', { className: 'utb-badge ' + (offline ? 'off' : 'on') }, offline ? t('page.offline') : t('page.online')),
          sqliteOk ? null : h('span', { className: 'utb-badge off' }, t('page.capability.sqliteMissing')),
          anchorMode === 'absent' ? h('span', { className: 'utb-badge off' }, t('page.capability.anchorMissing')) : null,
          plansFound === null ? null : h('span', { className: 'utb-badge' }, t('page.plansFound') + ' ' + plansFound),
          state && state.asks && state.asks.count > 0
            ? h('span', { className: 'utb-badge utb-ask-chip', 'data-ask-count': String(state.asks.count) }, t('exec.askCount').replace('{n}', String(state.asks.count)))
            : null,
          h(RunningStrip, { running: state && state.sessions ? state.sessions.running : null, t }),
          h('button', { type: 'button', className: 'utb-btn', onClick: scan, disabled: scanning }, scanning ? t('page.scanning') : t('page.scan')),
          h('button', { type: 'button', className: 'utb-btn', onClick: load }, t('page.refresh')),
          h('button', { type: 'button', className: 'utb-btn', onClick: close }, t('page.close')),
        ),
        state === null
          ? h('div', { className: 'utb-body' }, h('div', { className: 'utb-empty' }, t('page.loading')))
          : h('div', { className: 'utb-body' }, STAGES.map(stage => h(Column, {
            key: stage, stage, cards: byStage[stage] || [],
            archivedCards: stage === 'done' ? archivedDone : [],
            archivedOpen: stage === 'done' ? archivedOpen : false,
            onToggleArchived: stage === 'done' ? () => setArchivedOpen(value => !value) : undefined,
            t, onOpen: openDetail, onDragStart: (card) => setDragging(card || null),
            onDrop: handleDrop, dropTarget: dropKindFor(stage),
            lane: stage === 'execution' && state && state.execution ? state.execution.sessions : null, onOpenSession: openSessionRow,
            stalled: stage === 'execution' && state && state.execution ? state.execution.stalled : null,
            onArchive: archiveCard, onUnarchive: unarchiveCard,
          }))),
        h('div', { className: 'utb-foot' },
          h('span', null, t('page.revision') + ' ' + (state ? state.viewRev : 0)),
          state && state.cursor ? h('span', null, 'cursor ' + state.cursor) : null,
          error ? h('span', { className: 'utb-err' }, error) : null,
        ),
        detailCard
          ? h(Detail, {
            card: detailCard, plans: detailPlans, sessions: detailSessions, events: detailEvents, t,
            onClose: () => setDetailId(null), onSave: saveDetail, onAccept: acceptCard, onBind: bindSession,
          })
          : null,
        toast ? h('div', { className: 'utb-toast', role: 'status', 'data-tone': String(toast).indexOf(translate('toast.reminder')) === 0 ? 'reminder' : undefined }, toast) : null,
      )
    }
    /* 主栏整页形态（`main` 席位）：看板占满主栏，关闭走 layout.selectPanel(null)。
       与浮层形态共用 Board —— 区别只在容器与关闭通道，不复制看板逻辑。 */
    function Page({ onClose }) {
      const fallbackClose = useCallback(() => setBoardOpen(false), [])
      const close = typeof onClose === 'function' ? onClose : fallbackClose
      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onKey = (event) => {
          if (event && event.key === 'Escape') close()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [close])
      return h('div', { className: 'utb-page' },
        h('div', { className: 'utb-panel utb-page-panel' },
          h(Board, { t: translate, onClose: close })))
    }
    /* 浮层形态（旧宿主 / 席位缺席时的退路）：`sidebar.footer.action` 按钮切换。 */
    function OverlayPage() {
      const open = useBoardOpen()
      useEffect(() => {
        if (!open || typeof window === 'undefined') return undefined
        const onKey = (event) => { if (event && event.key === 'Escape') setBoardOpen(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])
      if (!open) return null
      return h('div', { className: 'utb-overlay', onClick: (event) => { if (event.target === event.currentTarget) setBoardOpen(false) } },
        h('div', { className: 'utb-panel' }, h(Board, { t: translate })))
    }
    function FooterEntry() {
      const open = useBoardOpen()
      return h('button', { type: 'button', className: 'utb-entry', title: translate('entry.title'), 'aria-label': translate('entry.title'), 'aria-pressed': open ? 'true' : 'false', onClick: () => setBoardOpen(!open) },
        h('span', { 'aria-hidden': 'true' }, '\u25a4'))
    }
    function TaskboardIcon({ size }) {
      const edge = size === undefined ? 16 : size
      return h('svg', {
        width: edge, height: edge, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
      },
        h('rect', { x: 1.6, y: 2.6, width: 12.8, height: 10.8, rx: 2, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('path', { d: 'M4.4 5.6v5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('path', { d: 'M8 5.6v5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('path', { d: 'M11.6 5.6v2.6', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      )
    }
    /* Render seam for test/client-materialize.test.mjs: the host ignores extra
       module keys, and these let the suite assert real element trees without a
       DOM renderer. */
    const __test = {
      Board, Column, Card, Detail, Page, OverlayPage, FooterEntry, TaskboardIcon,
      planProgress, planBar, metaChip, archiveButton, ARCHIVE_DAYS, fetchState, LOCALES, STAGES,
      RunningStrip, shortId, LiveLane, StalledLane, LaneRow, openHostSession, probeService, askStrip, askText,
      canAdvance, canSkipToDone, attemptMove, missingText, submitWrite,
      sortCards, readSort, writeSort, parseSort, SortSelect, SORT_OPTIONS, SORT_KEY,
      railGeometry, railScrollFromPointer, paintThumb, RAIL_MIN_THUMB,
      isOpen: () => boardOpen,
      setBoardOpen,
    }
    return {
      inject: ['slots', 'locale'],
      __test,
      apply(ctx) {
        hostCtx = ctx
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
        /* 入口形态按席位探测（不判版本）：有 panellist+main 走整页，否则退回 footer.action+overlay。 */
        safeEffect('entry', () => {
          const slots = ctx.get('slots')
          if (slots === undefined || typeof slots.inject !== 'function') return () => {}
          let rowSeat = false, mainSeat = false, wired = false, mode = null, teardown = null
          const closePage = () => {
            try {
              const layout = ctx.get('layout')
              if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null)
            } catch {
              // Navigation belongs to the host; a refused close is not ours to repair.
            }
          }
          const mountPage = () => {
            // 导航行的组件就是图标本身：宿主经 `sidebar.panel.icon` 工厂槽把
            // `{size, active}` 透传进来（官方「自动化任务」同款写法）。
            const row = slots.inject(PANEL_SEAT, () => slots.register({
              name: PANEL_SEAT, id: PANEL_ID, order: ENTRY_ORDER,
              label: () => translate('entry.title'), locale: NS,
            }, TaskboardIcon))
            const page = slots.inject(MAIN_SEAT, () => slots.register({
              name: MAIN_SEAT, key: PANEL_ID, locale: NS,
            }, () => h(Page, { onClose: closePage })))
            return () => { page(); row() }
          }
          const mountOverlay = () => {
            const overlay = slots.inject('shell.overlay', () => slots.register({
              name: 'shell.overlay', id: 'union-taskboard.page', order: 40, locale: NS,
            }, OverlayPage))
            const footer = slots.inject('sidebar.footer.action', () => slots.register({
              name: 'sidebar.footer.action', id: 'union-taskboard.navigation', order: 40,
              label: () => translate('entry.title'), locale: NS,
            }, FooterEntry))
            return () => { footer(); overlay() }
          }
          const sync = () => {
            if (!wired) return
            const want = rowSeat && mainSeat ? 'page' : 'overlay'
            if (mode === want) return
            if (teardown !== null) { const off = teardown; teardown = null; off() }
            mode = want
            teardown = want === 'page' ? mountPage() : mountOverlay()
          }
          const onSeat = () => { if (wired) sync() }
          const offRowSeat = slots.inject(PANEL_SEAT, () => {
            rowSeat = true
            onSeat()
            return () => { rowSeat = false; onSeat() }
          })
          const offMainSeat = slots.inject(MAIN_SEAT, () => {
            mainSeat = true
            onSeat()
            return () => { mainSeat = false; onSeat() }
          })
          wired = true
          sync()
          return () => {
            wired = false
            try { offRowSeat() } catch { /* seat already gone */ }
            try { offMainSeat() } catch { /* seat already gone */ }
            if (teardown !== null) { const off = teardown; teardown = null; off() }
          }
        })
      },
    }
  },
})
