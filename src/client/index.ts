/**
 * The client half's assembly root: locale table, board state, the HTTP writes,
 * the Board/Page/Overlay surfaces and the module export the host loads. The
 * board's parts live in typed modules under `src/client/`; this file keeps the
 * legacy `__ModuleLoader__.load({factory(require)})` call shape and wires the
 * factories with the host's React runtime.
 */
import { createAsks } from './asks.js'
import { createCards } from './cards.js'
import { API, ENTRY_ORDER, MAIN_SEAT, NS, PANEL_ID, PANEL_SEAT, POLL_MS, STAGES, fetchState, getHostCtx, setHostCtx, setTranslate, t as translate } from './core.js'
import { ensureStyle } from './styles.js'
import { createDrawer } from './drawer.js'
import { createLanes } from './lanes.js'
import { ARCHIVE_DAYS, RAIL_MIN_THUMB, SORT_KEY, SORT_OPTIONS, askText, num, paintThumb, parseSort, planProgress, railGeometry, railScrollFromPointer, readSort, shortId, sortCards, splitStep, writeSort } from './lookup.js'
import { createPanel } from './panel.js'
import type { HostContext, PlanSnapshot, ReactRuntime } from './types.js'

declare global {
  interface Window {
    __ModuleLoader__: { load: (spec: Record<string, unknown>) => void }
    __dshSessionsOpen?: (sessionId: string) => void
  }
}

/* Dictionaries mirror locale/*.json ; test/locale.test.mjs fails when they drift. */
export const LOCALES = {
      zh:       {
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
        "card.updated": "更新于",
        "card.bindings": "绑定",
        "detail.objective": "目标",
        "detail.requirements": "需求",
        "detail.acceptance": "验收",
        "detail.plan": "计划目录",
        "detail.noPlan": "不绑定计划",
        "detail.sessions": "会话绑定",
        "detail.none": "暂无",
        "detail.bind": "绑定",
        "detail.unbind": "解绑",
        "detail.timeline": "事件时间线",
        "detail.save": "保存",
        "detail.saved": "已保存",
        "toast.rejected": "被拒绝：",
        "toast.notAdjacent": "只能拖到相邻的下一区",
        "card.state.running": "运行中",
        "card.state.stale": "停滞",
        "card.state.offline": "离线",
        "card.state.finished": "已完成",
        "sort.label": "排序",
        "sort.seqAsc": "编号 ↑",
        "sort.seqDesc": "编号 ↓",
        "sort.updatedAsc": "更新时间 ↑",
        "sort.updatedDesc": "更新时间 ↓",
        "sort.titleAsc": "名称 ↑",
        "sort.titleDesc": "名称 ↓",
        "card.archived": "已归档",
        "card.tasks": "任务",
        "card.checklist": "清单",
        "archive.folder": "归档",
        "archive.card": "归档此卡",
        "archive.restore": "取消归档",
        "running.label": "运行中会话",
        "exec.title": "执行中会话",
        "exec.todos": "待办",
        "exec.eta": "预计",
        "exec.bound": "已绑定",
        "exec.unbound": "未绑定",
        "exec.plan": "计划",
        "exec.none": "无目标",
        "zone.parked": "搁置区",
        "zone.parkedHint": "搁置：本轮不推进；会话在跑时归位执行区，没在跑且未完成的留在搁置区。",
        "exec.copyHint": "点击复制完整会话 ID",
        "exec.copied": "已复制",
        "exec.doing": "进行中",
        "exec.blocked": "阻塞",
        "exec.card": "卡片",
        "detail.confirm": "验收备注（人工覆盖 checklist 时填依据）",
        "detail.accept": "人工验收 → 完成区",
        "toast.reminder": "提醒：",
        "exec.planName": "计划",
        "exec.noPlan": "未绑定计划",
        "exec.copyId": "复制 ID",
        "exec.stalled": "停滞",
        "exec.stalledHint": "这些会话已不在运行且任务已完成，等待人工验收；点开查看最后一步",
        "exec.ask": "等你回答",
        "exec.askCount": "{n} 个在等你回答",
        "exec.askHint": "该会话挂在 ask_user_question 上，回答后才会继续",
        "card.ask": "等你回答",
        "card.askHint": "有绑定会话正在等你回答",
        "toast.sessionOpenFallback": "无法在当前窗口打开会话，已复制 sessionId",
        "detail.sessionSearch": "搜索会话名称或 ID",
        "detail.sessionNoMatch": "没有匹配的会话",
        "detail.sessionBound": "已绑定会话",
        "detail.confirmRequired": "请填写验收备注",
        "detail.acceptConfirm1": "请核对当前门槛进度，再继续二次确认：",
        "detail.acceptConfirm2": "再次确认：覆盖未完成门槛并标记为完成，事件记为人工 override",
        "detail.acceptContinue": "继续",
        "detail.acceptCancel": "取消",
        "detail.acceptOverride": "确认覆盖并完成",
        "detail.acceptUnreadable": "未读取"
      },
      en:       {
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
        "card.updated": "Updated",
        "card.bindings": "Bindings",
        "detail.objective": "Objective",
        "detail.requirements": "Requirements",
        "detail.acceptance": "Acceptance",
        "detail.plan": "Plan directory",
        "detail.noPlan": "No plan",
        "detail.sessions": "Session bindings",
        "detail.none": "None yet",
        "detail.bind": "Bind",
        "detail.unbind": "Unbind",
        "detail.timeline": "Event timeline",
        "detail.save": "Save",
        "detail.saved": "Saved",
        "toast.rejected": "Rejected:",
        "toast.notAdjacent": "only the next adjacent zone accepts a drop",
        "card.state.running": "Running",
        "card.state.stale": "Stale",
        "card.state.offline": "Offline",
        "card.state.finished": "Finished",
        "sort.label": "Sort",
        "sort.seqAsc": "Sequence ↑",
        "sort.seqDesc": "Sequence ↓",
        "sort.updatedAsc": "Updated ↑",
        "sort.updatedDesc": "Updated ↓",
        "sort.titleAsc": "Name ↑",
        "sort.titleDesc": "Name ↓",
        "card.archived": "Archived",
        "card.tasks": "Tasks",
        "card.checklist": "Checklist",
        "archive.folder": "Archive",
        "archive.card": "Archive this card",
        "archive.restore": "Unarchive",
        "running.label": "Running sessions",
        "exec.title": "Live sessions",
        "exec.todos": "Todos",
        "exec.eta": "ETA",
        "exec.bound": "Bound",
        "exec.unbound": "Unbound",
        "exec.plan": "Plan",
        "exec.none": "No objective",
        "zone.parked": "Parked",
        "zone.parkedHint": "Parked: not moving this round; moved to Execution while its session runs, and stays here when it is not running and unfinished.",
        "exec.copyHint": "Click to copy the full session id",
        "exec.copied": "Copied",
        "exec.doing": "Doing",
        "exec.blocked": "Blocked",
        "exec.card": "Card",
        "detail.confirm": "Acceptance note (needed to override the checklist)",
        "detail.accept": "Accept as done",
        "toast.reminder": "Note:",
        "exec.planName": "Plan",
        "exec.noPlan": "No plan bound",
        "exec.copyId": "Copy id",
        "exec.stalled": "Stalled",
        "exec.stalledHint": "These sessions are no longer running and their work is complete, awaiting human acceptance; expand to see the last step",
        "exec.ask": "Waiting for you",
        "exec.askCount": "{n} waiting for you",
        "exec.askHint": "The session is blocked on a question; answering resumes it",
        "card.ask": "Waiting for you",
        "card.askHint": "A bound session is waiting for your answer",
        "toast.sessionOpenFallback": "Could not open the session here; sessionId copied",
        "detail.sessionSearch": "Search session name or ID",
        "detail.sessionNoMatch": "No matching sessions",
        "detail.sessionBound": "Bound sessions",
        "detail.confirmRequired": "An acceptance note is required",
        "detail.acceptConfirm1": "Review the current gate progress before the second confirmation:",
        "detail.acceptConfirm2": "Confirm again: override unfinished gates and mark this card done; the event is recorded as a human override",
        "detail.acceptContinue": "Continue",
        "detail.acceptCancel": "Cancel",
        "detail.acceptOverride": "Override and mark done",
        "detail.acceptUnreadable": "Not read"
      }
    }

window.__ModuleLoader__.load({
  id: 'dsh-union-taskboard',
  factory(require: (name: string) => unknown) {
    const React = require('react') as ReactRuntime
    const h = React.createElement
    const useCallback: (fn: (...args: any[]) => any, deps?: any) => any = React.useCallback
    const useEffect: (effect: () => void | (() => void), deps?: any) => void = React.useEffect
    const useRef: (initial?: any) => { current: any } = React.useRef
    const useState: (initial?: any) => [any, (next?: any) => void] = React.useState
    const cards = createCards({ h })
    const lanes = createLanes({ h, useState: React.useState })
    const asks = createAsks({ h })
    const drawer = createDrawer({ h, useState: React.useState })
    const panel = createPanel({ h, useState: React.useState, useRef, useCallback, useEffect, Card: cards.Card, LiveLane: lanes.LiveLane, StalledLane: lanes.StalledLane })
    const { Card, metaChip, chipCard, planBar, archiveButton } = cards
    const { RunningStrip, LaneRow, LiveLane, StalledLane, probeService, openHostSession, copyText } = lanes
    const { askStrip } = asks
    const { Detail } = drawer
    const { Column, SortSelect } = panel
    const openListeners = new Set<(open: boolean) => void>()
    let boardOpen = false
    function setBoardOpen(value: boolean): void {
      boardOpen = Boolean(value)
      for (const listener of [...openListeners]) listener(boardOpen)
    }
    function useBoardOpen() {
      const [value, setValue] = useState(boardOpen)
      useEffect(() => {
        const listener = (next: boolean) => setValue(next)
        openListeners.add(listener)
        setValue(boardOpen)
        return () => openListeners.delete(listener)
      }, [])
      return value
    }


    /* Forward flow: `parked` is a side branch — finishing never requires parking first. */
    const FLOW = ['requirements', 'plan', 'execution', 'done']
    const canAdvance = (fromStage: string | null | undefined, toStage: string | null | undefined): boolean => {
      const from = FLOW.indexOf(String(fromStage || ''))
      const to = FLOW.indexOf(String(toStage || ''))
      /* 任意区可拖入搁置；搁置只可拖回执行区。 */
      if (toStage === 'parked') return fromStage !== 'done'
      if (fromStage === 'parked') return toStage === 'execution'
      return from >= 0 && to === from + 1
    }
    /* R4: a plan card ≥85% ticked may be dragged straight to `done`; the server re-checks. */
    function canSkipToDone(card: { stage?: string; plan?: PlanSnapshot | null } | null | undefined): boolean {
      if (!card || card.stage !== 'plan') return false
      const progress = planProgress(card.plan)
      return Boolean(progress && progress.percent >= 85)
    }
    async function submitWrite(body: Record<string, unknown>): Promise<Record<string, any>> {
      const response = await fetch(API + '/task', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) })
      let parsed = null
      try { parsed = await response.json() } catch { parsed = null }
      return parsed && typeof parsed === 'object' ? parsed : { ok: false, error: { code: 'BAD_RESPONSE', message: 'HTTP ' + response.status } }
    }
    /* Binding payload is built in one place so the display title and the id
       fallback stay identical for every caller. */
    function bindPayload(payload: { op?: string; id: string; sessionId: string; sessionTitle?: string }): Record<string, unknown> {
      return {
        action: payload.op === 'unbind' ? 'unbind' : 'bind', id: payload.id,
        sessionId: payload.sessionId, sessionTitle: payload.sessionTitle || payload.sessionId, actor: 'user',
      }
    }
    async function attemptMove(input: Record<string, any>): Promise<{ ok: boolean; code?: string; missing: any[]; noop?: boolean; body?: any; message?: string }> {
      const card = input && input.card ? input.card : {}
      const toStage = input ? input.toStage : ''
      const fromStage = card.stage
      const override = (input && input.override) === true
      const call = (input && input.submit) || submitWrite
      if (!toStage || fromStage === toStage) return { ok: true, noop: true, missing: [] }
      if (STAGES.indexOf(toStage) < STAGES.indexOf(fromStage)) {
        return { ok: false, code: 'STAGE_BACKWARD', missing: [{ field: 'stage', why: '不能拖回上一区' }] }
      }
      // Human acceptance may close a plan/execution/parked card without
      // walking every zone; the server also waives the task/checklist gates
      // for actor=user and records the skipped progress as warnings.
      const manualDone = toStage === 'done' && (fromStage === 'plan' || fromStage === 'execution' || fromStage === 'parked')
      if (!canAdvance(fromStage, toStage) && !(toStage === 'done' && (manualDone || override || canSkipToDone(card)))) {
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
          confirm: (input && input.confirm) || '', force: (input && input.force) === true, override,
        })
      } catch (error) {
        const message = String((error && error.message) || error)
        return { ok: false, code: 'NETWORK', missing: [{ field: 'NETWORK', why: message }], message }
      }
      if (body && body.ok) return { ok: true, body, missing: [] }
      const code = (body && body.error && body.error.code) || (body && body.code) || 'WRITE_FAILED'
      const message = (body && body.error && body.error.message) || (body && body.message) || ''
      const missing = (body && Array.isArray(body.missing) ? body.missing : null)
        || (body && body.error && Array.isArray(body.error.missing) ? body.error.missing : [])
        || []
      /* A route can reject without `missing[]` (409 CONFLICT, 400/500, bad response).
         Never show a bare "被拒绝:": name the code and the server's message. */
      if (missing.length === 0 && body) missing.push({ field: code, why: message || '写入被拒绝' })
      return { ok: false, code, missing, body }
    }
    function missingText(missing: any[] | null | undefined, t: (key: string) => string): string {
      const parts = (Array.isArray(missing) ? missing : []).filter(Boolean).map((item) => {
        const why = item.why || item.message || '', field = item.field || item.code || ''
        return why ? field + ' ' + why : field
      })
      return parts.length === 0 ? t('toast.rejected') : t('toast.rejected') + ' ' + parts.join('；')
    }

    function Board({ t, onClose }: { t: (key: string) => string; onClose?: () => void }) {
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
        const onSnapshot = (event: { data?: string }) => {
          try {
            applyState(JSON.parse(String(event.data || '{}')))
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
          setDetailEvents(all.filter((event: any) => !event.taskId || event.taskId === card.id))
        } catch (failure) {
          setToast(String((failure && failure.message) || failure))
        }
      }, [])
      const saveDetail = useCallback(async (payload: Record<string, unknown>) => {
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
      const bindSession = useCallback(async (payload: { op?: string; id: string; sessionId: string; sessionTitle?: string }) => {
        try {
          const body = await submitWrite(bindPayload(payload))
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
      const notice = (result: any): void => {
        const gate = result && result.body && result.body.gate
        const warnings = gate && Array.isArray(gate.warnings) ? gate.warnings : []
        setToast(warnings.length ? translate('toast.reminder') + ' ' + warnings.map((item: any) => item.why).join('；') : null)
      }
      const handleDrop = useCallback(async (id: string, toStage: string) => {
        setDragging(null)
        const card = (state && Array.isArray(state.tasks) ? state.tasks : []).find((item: any) => item.id === id)
        if (!card) return
        const result = await attemptMove({ card, toStage })
        if (result.ok) return (notice(result), load())
        const reason = result.code === 'STAGE_SKIP' || result.code === 'STAGE_BACKWARD'
          ? ' · ' + translate('toast.notAdjacent')
          : ''
        setToast(missingText(result.missing, translate) + reason)
      }, [state, load])
      const acceptCard = useCallback(async (card: any, note: string, override?: boolean) => {
        const result = await attemptMove({ card, toStage: 'done', confirm: note, override: override === true })
        if (!result.ok) return setToast(missingText(result.missing, translate))
        notice(result)
        await load()
      }, [load])
      /* 打开失败不是「无反应」：复制 sessionId 再给一句说明，用户至少拿到了 id。 */
      const openSessionRow = useCallback((sessionId: string) => {
        if (openHostSession(sessionId)) return
        copyText(sessionId)
        setToast(translate('toast.sessionOpenFallback'))
      }, [])
      const tasks = state && Array.isArray(state.tasks) ? state.tasks : []
      const dropKindFor = (stage: string) => (!dragging ? undefined : canAdvance(dragging.stage, stage) ? 'advance' : stage === 'done' && canSkipToDone(dragging) ? 'skip' : undefined)
      /* Archived cards are still `done` in the ledger; they leave the column body only. */
      const live = tasks.filter((card: any) => !card.archived)
      const archivedDone = sortCards(tasks.filter((card: any) => card.archived), sort.mode, sort.dir)
      /* 列归属由宿主决定（搁置卡会话在跑时归位执行区）；旧宿主无 stages 时回退 card.stage。 */
      const buckets: any = (state && state.stages) || {}, byStage: Record<string, any[]> = {}, placed = new Map<string, string>()
      const relocated = new Set(Array.isArray(buckets.relocated) ? buckets.relocated : [])
      for (const stage of STAGES) { byStage[stage] = []; for (const item of ((buckets.byStage && buckets.byStage[stage]) || []) as Array<{ id: string }>) placed.set(item.id, stage) }
      for (const card of live as any[]) {
        const stage = placed.get(card.id) || card.stage
        ;(byStage[stage] || (byStage[stage] = [])).push(relocated.has(card.id) ? { ...card, relocated: true } : card)
      }
      for (const stage of STAGES) byStage[stage] = sortCards(byStage[stage], sort.mode, sort.dir)
      const mutateArchive = useCallback(async (body: Record<string, unknown>) => {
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
      const archiveCard = useCallback((card: any) => mutateArchive({ op: 'archive', id: card.id }), [mutateArchive])
      const unarchiveCard = useCallback((card: any) => mutateArchive({ op: 'restore', id: card.id }), [mutateArchive])
      const sqliteOk = !state?.capability?.sqlite || state.capability.sqlite.ok !== false
      const anchorMode = state?.capability?.anchor ? state.capability.anchor.mode : 'absent'
      const plansFound = state && state.plans && Array.isArray(state.plans.plans) ? state.plans.plans.length : null
      const detailCard = detailId ? tasks.find((item: any) => item.id === detailId) : null
      return h('div', { className: 'utb-root', style: { display: 'contents' } },
        h('div', { className: 'utb-head' },
          h('div', null,
            h('div', { className: 'utb-title' }, t('page.title')),
            h('div', { className: 'utb-sub' }, t('page.subtitle')),
          ),
          h('div', { className: 'utb-spacer' }),
          h(SortSelect, {
            sort, t,
            onChange: (value: string) => { const next = parseSort(value); setSort(next) },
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
            onToggleArchived: stage === 'done' ? () => setArchivedOpen((value: boolean) => !value) : undefined,
            t, onOpen: openDetail, onDragStart: (card: any) => setDragging(card || null),
            onDrop: handleDrop, dropTarget: dropKindFor(stage),
            lane: stage === 'execution' && state && state.execution ? state.execution.sessions : null, onOpenSession: openSessionRow,
            stalled: stage === 'execution' && state && state.execution ? state.execution.stalled : stage === 'parked' && state && state.parked ? state.parked.stalled : null,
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

    function Page({ onClose }: { onClose?: () => void }) {
      const fallbackClose = useCallback(() => setBoardOpen(false), [])
      const close = typeof onClose === 'function' ? onClose : fallbackClose
      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onKey = (event: { key?: string }) => {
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
    function OverlayPage(): any {
      const open = useBoardOpen()
      useEffect(() => {
        if (!open || typeof window === 'undefined') return undefined
        const onKey = (event: { key?: string }) => { if (event && event.key === 'Escape') setBoardOpen(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])
      if (!open) return null
      return h('div', { className: 'utb-overlay', onClick: (event: { target?: unknown; currentTarget?: unknown }) => { if (event.target === event.currentTarget) setBoardOpen(false) } },
        h('div', { className: 'utb-panel' }, h(Board, { t: translate })))
    }
    function FooterEntry(): any {
      const open = useBoardOpen()
      return h('button', { type: 'button', className: 'utb-entry', title: translate('entry.title'), 'aria-label': translate('entry.title'), 'aria-pressed': open ? 'true' : 'false', onClick: () => setBoardOpen(!open) },
        h('span', { 'aria-hidden': 'true' }, '\u25a4'))
    }
    function TaskboardIcon({ size }: { size?: number }) {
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

    const __test = {
      Board, Column, Card, Detail, Page, OverlayPage, FooterEntry, TaskboardIcon,
      planProgress, planBar, metaChip, archiveButton, ARCHIVE_DAYS, fetchState, LOCALES, STAGES,
      RunningStrip, shortId, LiveLane, StalledLane, LaneRow, openHostSession, probeService, askStrip, askText,
      canAdvance, canSkipToDone, attemptMove, missingText, submitWrite, bindPayload,
      sortCards, readSort, writeSort, parseSort, SortSelect, SORT_OPTIONS, SORT_KEY,
      railGeometry, railScrollFromPointer, paintThumb, RAIL_MIN_THUMB,
      isOpen: () => boardOpen,
      setBoardOpen,
    }

    function apply(ctx: HostContext): void {
      setHostCtx(ctx)
      ensureStyle()
      const safeEffect = (label: string, register: () => (() => void) | void) => ctx.effect(() => {
        try {
          return register()
        } catch (error) {
          console.warn('[union-taskboard] ' + label + ' 注册失败', error)
          return () => {}
        }
      }, 'union-taskboard: ' + label)
      safeEffect('locale', () => ctx.locale.register(NS, LOCALES))
      const bound = ctx.locale.bind(NS)
      setTranslate((key: string) => {
        try {
          const value = bound(key)
          return value === undefined || value === null ? key : value
        } catch {
          return key
        }
      })
      /* 入口形态按席位探测（不判版本）：有 panellist+main 走整页，否则退回 footer.action+overlay。 */
      safeEffect('entry', () => {
        const slots = ctx.get('slots')
        if (slots === undefined || typeof slots.inject !== 'function') return () => {}
        let rowSeat = false, mainSeat = false, wired = false, mode: string | null = null, teardown: (() => void) | null = null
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
          const pageSeat = slots.inject(MAIN_SEAT, () => slots.register({
            name: MAIN_SEAT, key: PANEL_ID, locale: NS,
          }, () => h(Page, { onClose: closePage })))
          return () => { pageSeat(); row() }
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
    }

    return {
      inject: ['slots', 'locale'],
      __test,
      apply,
    }
  },
})
