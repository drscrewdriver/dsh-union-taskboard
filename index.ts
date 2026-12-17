import path from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { createConfigReader } from './src/config.js'
import type { NormalizedConfig } from './src/config.js'
import { probeAnchor, probeCapabilities } from './src/capability.js'
import { closeDb, openDb } from './src/db.js'
import type { SqliteDatabase } from './src/db.js'
import { createAnchorClient } from './src/anchor-client.js'
import type { AnchorClient } from './src/anchor-client.js'
import { createLiveView, createProgressPoller } from './src/live.js'
import type { LiveView, ProgressPoller } from './src/live.js'
import { createExecutionWatch } from './src/watch.js'
import type { ExecutionWatch, WatchTask } from './src/watch.js'
import { createWaiterBus } from './src/waiter.js'
import type { WaiterBus } from './src/waiter.js'
import { propose } from './src/proposals.js'
import { maxCursor } from './src/ledger.js'
import { createStreamHub } from './src/stream.js'
import type { StreamHub } from './src/stream.js'
import { registerRoutes } from './src/routes.js'
import type { CapabilityLike, RouteServices, RouteWebServer, SummaryLike } from './src/routes.js'
import { registerTools } from './src/tools.js'
import type { HostTools, ToolServices } from './src/tools.js'
import { importPlans, scanPlans } from './src/plan-scan.js'
import type { PlanDescriptor } from './src/plan-scan.js'
import { archiveSweep, reloadTask, restoreCard } from './src/archive.js'
import { runningSessions } from './src/sessions.js'
import { resolveSessionTitle } from './src/session-title.js'
import { readAsks } from './src/asks.js'
import type { AskCacheEntry } from './src/asks.js'
import { createSessionCensus } from './src/census.js'
import type { SessionCensus } from './src/census.js'
import { resolvePluginRoot } from './src/plugin-root.js'

const PLUGIN_ROOT = resolvePluginRoot(path.dirname(fileURLToPath(import.meta.url)))

export const name = 'dsh-union-taskboard'
export const inject = ['tools', 'webServer', 'agents']

/** The host-context slice this plugin touches. */
export interface HostContext {
  tools?: HostTools
  webServer?: RouteWebServer
  get?: (name: string) => unknown
  effect?: (fn: () => unknown, label?: string) => unknown
}

/** Capability record as the board reports it (probes plus late additions). */
export interface CapabilityState {
  sqlite: { ok: boolean; code?: string; version?: string; reason?: string; path?: string }
  anchor: { ok: boolean; mode: string; code?: string; reason?: string }
  ask?: { ok: boolean; mode: string; source: string }
  at?: number
}

/** One plan scan outcome. */
export interface ScanRecord {
  ok: boolean
  at: number
  reason?: string
  error?: { code: string; message: string }
  plans?: number
  created?: number
  refreshed?: number
  failed?: unknown
}

/** One archive sweep outcome. */
export interface ArchiveRecord {
  ok: boolean
  at?: number
  reason?: string
  windowDays?: number
  archived?: unknown[]
  code?: string
  [field: string]: unknown
}

interface Internals {
  db: SqliteDatabase | null
  live: LiveView | null
  hub: StreamHub | null
  poller: ProgressPoller | null
  census: SessionCensus | null
  watch: ExecutionWatch | null
  waiters: WaiterBus
  anchorClient: AnchorClient | null
  capability: CapabilityState
  lastScan: ScanRecord | null
  lastError: { code: string; message: string; at: number } | null
  lastArchive: ArchiveRecord | null
  scanTimer: ReturnType<typeof setInterval> | null
  askCache: Map<string, AskCacheEntry>
}

/**
 * Settings card leaves. Every leaf is `.volatile()` so the host renders a form
 * field and edits take effect without a restart (except `dbPath`, see README).
 */
export const Config = z.object({
  dbPath: z.string().default('').volatile().description('SQLite 账本路径；空 = $DSH_HOME/union-taskboard/board.sqlite（改动需重启）'),
  scanOnOpen: z.boolean().default(true).volatile().description('插件加载时扫描 .agents/plans 并导入计划卡'),
  scanIntervalMs: z.number().step(1000).min(0).default(0).volatile().description('周期性重扫间隔（0 = 只在打开/按需扫描）'),
  streamThrottleMs: z.number().step(100).min(100).default(800).volatile().description('SSE 帧节流下限（毫秒，需重启）'),
  proposalsEnabled: z.boolean().default(true).volatile().description('对外建议端点（0.5.0 起生效）'),
  allowModelStageMove: z.boolean().default(true).volatile().description('允许模型在过门槛后推进卡（done 仍受人工验收限制）'),
  maxCards: z.number().step(1).min(1).default(500).volatile().description('一次视图最多组装的卡数'),
  censusIntervalMs: z.number().step(1000).min(1000).default(10000).volatile().description('会话普查间隔（毫秒）：全量读锚点列表，运行中但未绑定到卡的会话靠它显示'),
  archiveAfterDays: z.number().step(1).min(0).default(30).volatile().description('完成区卡归档窗口（天）：超窗把计划目录挪到 <workspace>/.archive/ 并移出完成区；0 = 关闭'),
  sseMaxClients: z.number().step(1).min(0).default(8).volatile().description('SSE 并发客户端上限（需重启）'),
})

/**
 * Base URL for the anchor HTTP fallback.
 *
 * Order: explicit env → `DSH_WEB_URL` → `DSH_WEB_PORT` → the host web server's
 * own origin. The origin matters on hosts that start the web server from code
 * instead of stamping the environment, which is exactly the shape where
 * "progress-union is working but the board says absent" used to happen.
 *
 * @param ctx - host context (`webServer` injected, `ctx.get` or direct property)
 * @returns origin string, or `''` when nothing is known
 */
export function anchorBaseUrl(ctx: HostContext | null | undefined): string {
  const explicit = process.env.DSH_UNION_TASKBOARD_ANCHOR_BASE
  if (explicit) return explicit
  const url = process.env.DSH_WEB_URL
  if (url) return url
  const port = process.env.DSH_WEB_PORT
  if (port) return `http://127.0.0.1:${port}`
  try {
    const direct = ctx && ctx.webServer
    const rawServer = direct || (ctx && typeof ctx.get === 'function' ? ctx.get('webServer') : null)
    const server = rawServer as { getOrigin?: () => unknown } | null
    if (server && typeof server.getOrigin === 'function') {
      const origin = server.getOrigin()
      if (origin && typeof origin === 'string') return origin
    }
  } catch {
    // `getOrigin` is optional host surface; absence degrades to no base URL.
  }
  return ''
}

/**
 * Host half. Probes capabilities, opens the ledger, then registers the HTTP
 * surface and the tool set. Startup failures are recorded and reported, never
 * thrown into the fiber: a board that cannot start must still explain why.
 * @param ctx - host context (injects `tools`, `webServer`, `agents`)
 * @param config - cordis Config object
 */
export async function apply(ctx: HostContext, config: unknown): Promise<void> {
  const configReader = createConfigReader(config)
  const cfgOf = (): NormalizedConfig => configReader.get()
  const internals: Internals = {
    db: null,
    live: null,
    hub: null,
    poller: null,
    census: null,
    watch: null,
    waiters: createWaiterBus(),
    anchorClient: null,
    capability: { sqlite: { ok: false, code: 'NOT_PROBED' }, anchor: { ok: false, mode: 'absent' } },
    lastScan: null,
    lastError: null,
    lastArchive: null,
    scanTimer: null,
    /* Session-id → ask reading, TTL'd by `src/asks.js`: the board and the SSE
       frame both read the same map, so one frame never costs a second walk. */
    askCache: new Map(),
  }
  const log = (...args: unknown[]): void => {
    const [level, message, detail] = args
    try {
      const sink = ((console as unknown as Record<string, (...a: unknown[]) => void>)[String(level)]) || console.warn
      if (detail === undefined) sink(`[union-taskboard] ${String(message)}`)
      else sink(`[union-taskboard] ${String(message)}`, detail)
    } catch {
      // Logging must never break startup.
    }
  }

  function workspaces(): string[] {
    const roots = new Set<string>()
    try {
      const agents = typeof ctx.get === 'function' ? (ctx.get('agents') as { list?: () => unknown[] } | null) : null
      const list = agents && typeof agents.list === 'function' ? agents.list() : []
      for (const agent of list) {
        const typed = agent as { session?: { header?: { cwd?: unknown } } } | null
        const cwd = typed && typed.session && typed.session.header ? typed.session.header.cwd : ''
        if (typeof cwd === 'string' && cwd.trim()) roots.add(cwd)
      }
    } catch (error) {
      log('warn', '无法从 agents 枚举工作区', error)
    }
    if (roots.size === 0) roots.add(process.cwd())
    return [...roots]
  }

  function scanNow(reason: string): ScanRecord {
    if (!internals.db) return { ok: false, code: 'SQLITE_UNAVAILABLE', at: Date.now() } as ScanRecord & { code: string }
    const at = Date.now()
    try {
      const summary = importPlans(internals.db, { workspaces: workspaces(), actor: 'scan', now: at })
      internals.lastScan = {
        ok: true,
        at,
        reason,
        plans: summary.plans.length,
        created: summary.created.length,
        refreshed: summary.refreshed.length,
        failed: summary.failed,
      }
    } catch (error) {
      const typed = error as { code?: string; message?: string } | null
      internals.lastScan = { ok: false, at, reason, error: { code: typed?.code || 'SCAN_FAILED', message: String(typed?.message ?? error) } }
      log('warn', '计划扫描失败', error)
    }
    if (internals.live) internals.live.bump()
    if (internals.hub) internals.hub.broadcast()
    if (internals.poller) internals.poller.refresh().catch(() => {})
    if (internals.db) {
      try {
        archiveNow('scan')
      } catch (error) {
        log('warn', '完成区归档失败', error)
      }
      internals.waiters.wake(maxCursor(internals.db))
    }
    return internals.lastScan as ScanRecord
  }

  /**
   * Move aged-out done cards to `<workspace>/.archive/`. Runs after a plan scan
   * and on demand from the board; a zero window disables it entirely so tests
   * and users can pin the done list.
   * @param reason - why the sweep ran (recorded in `lastArchive`)
   * @returns sweep summary, or `{ok:false, code}` when there is no ledger
   */
  function archiveNow(reason: string): ArchiveRecord {
    if (!internals.db) return { ok: false, code: 'SQLITE_UNAVAILABLE' }
    const cfg = cfgOf()
    const summary = archiveSweep({ db: internals.db, windowDays: cfg.archiveAfterDays })
    internals.lastArchive = { ok: true, at: Date.now(), reason, windowDays: cfg.archiveAfterDays, ...summary }
    if (summary.archived.length > 0) {
      if (internals.live) internals.live.bump()
      if (internals.hub) internals.hub.broadcast()
      if (internals.poller) internals.poller.refresh().catch(() => {})
      internals.waiters.wake(maxCursor(internals.db))
    }
    return internals.lastArchive
  }

  /**
   * Put one archived card back under `.agents/plans/` and out of the archive list.
   * @param id - card id or `UT-<seq>`
   * @returns `{ok, task}` or an error value
   */
  function restoreNow(id: string): { ok: boolean; task?: unknown; error?: { code: string; message: string } } {
    if (!internals.db) return { ok: false, error: { code: 'SQLITE_UNAVAILABLE', message: '账本未打开' } }
    const task = internals.live ? internals.live.snapshot().tasks.find(item => item.id === id || item.code === id) : null
    if (!task) return { ok: false, error: { code: 'NOT_FOUND', message: '卡不存在' } }
    if (!Number(task.archivedAt || 0)) return { ok: false, error: { code: 'NOT_ARCHIVED', message: '该卡未归档' } }
    const result = restoreCard({ db: internals.db, task: task as unknown as Parameters<typeof restoreCard>[0] extends { task: infer T } ? T : never })
    if (!result.ok) return { ok: false, error: { code: String(result.reason), message: String(result.error || result.reason) } }
    if (internals.live) internals.live.bump()
    if (internals.hub) internals.hub.broadcast()
    return { ok: true, task: reloadTask(internals.db, task.id) }
  }

  function listPlansNow(): Array<Record<string, unknown>> {
    const plans: Array<Record<string, unknown>> = []
    for (const workspace of workspaces()) {
      try {
        for (const plan of scanPlans(workspace) as PlanDescriptor[]) {
          plans.push({
            slug: plan.slug,
            root: plan.root,
            workspace: plan.workspace,
            tasksMtime: plan.tasksMtime,
            hasSpec: plan.hasSpec,
            hasChecklist: plan.hasChecklist,
          })
        }
      } catch (error) {
        log('warn', `扫描计划目录失败：${workspace}`, error)
      }
    }
    return plans
  }

  async function listSessionsNow(): Promise<{ mode: string; sessions: unknown[]; running: unknown[] }> {
    if (!internals.anchorClient) return { mode: 'absent', sessions: [], running: [] }
    try {
      const entries = await internals.anchorClient.list()
      const sessions = entries.map(entry => {
        const anchor = entry.anchor as { board?: { summary?: { percent?: unknown; done?: unknown; total?: unknown } | null } | null; time?: { staleMin?: unknown } | null } | null
        const summary = (anchor && anchor.board && anchor.board.summary) || {}
        const time = (anchor && anchor.time) || {}
        return {
          sessionId: entry.sessionId,
          title: resolveSessionTitle(ctx, entry.sessionId),
          percent: Number(summary.percent ?? 0) || 0,
          done: Number(summary.done ?? 0) || 0,
          total: Number(summary.total ?? 0) || 0,
          staleMin: Number(time.staleMin ?? 0) || 0,
        }
      })
      const cards = internals.live ? internals.live.snapshot().tasks : []
      return { mode: internals.anchorClient.mode, sessions, running: runningSessions({ sessions }, cards) }
    } catch (error) {
      log('warn', '读取锚点列表失败', error)
      return { mode: internals.anchorClient.mode, sessions: [], running: [] }
    }
  }

  function buildAnchorClient(): AnchorClient {
    return createAnchorClient({
      ctx,
      baseUrl: anchorBaseUrl(ctx),
      mode: internals.capability.anchor.mode,
    })
  }

  let anchorReprobe: Promise<boolean> | null = null

  /**
   * Re-probe the anchor plane on demand.
   *
   * The host may load `progressUnion`'s anchor service *after* this plugin, in
   * which case the apply-time probe says `absent` forever and the board claims
   * "not detected" while progress-union is busy. Re-probing is therefore driven
   * by reads (`/state`), not by a timer: no clock, no window, deterministic in
   * tests, and zero I/O when there is nothing to look for.
   *
   * Only `mode === 'absent'` triggers work; concurrent callers share one
   * in-flight probe so a burst of `/state` requests cannot stack probes.
   *
   * @returns `true` when a client was rebuilt and injected
   */
  async function reprobeAnchor(): Promise<boolean> {
    if (internals.capability.anchor.mode !== 'absent') return false
    if (anchorReprobe) return anchorReprobe
    const run = (async (): Promise<boolean> => {
      try {
        const capability = await probeAnchor(ctx, { baseUrl: anchorBaseUrl(ctx) })
        if (!capability || capability.mode === 'absent') return false
        internals.capability = { ...internals.capability, anchor: capability, at: Date.now() }
        internals.anchorClient = buildAnchorClient()
        if (internals.poller) internals.poller.setAnchorClient(internals.anchorClient)
        if (internals.watch) internals.watch.setAnchorClient(internals.anchorClient)
        /* The census holds its own client reference; without this swap a
           late-loaded progress-union stays invisible to the header strip. */
        if (internals.census) internals.census.setAnchorClient(internals.anchorClient)
        if (internals.live) internals.live.bump()
        if (internals.hub) internals.hub.broadcast()
        if (internals.poller) internals.poller.refresh().catch(() => {})
        if (internals.census) internals.census.refresh?.()?.catch(() => {})
        log('info', `锚点已就绪：${capability.mode}`)
        return true
      } catch (error) {
        log('warn', '锚点重探失败', error)
        return false
      }
    })()
    anchorReprobe = run
    try {
      return await run
    } finally {
      if (anchorReprobe === run) anchorReprobe = null
    }
  }

  /**
   * Read the pending-question plane for the sessions the board already renders,
   * then publish it into the live view. Called from `/state` and the SSE snapshot
   * only, so a board that nobody watches costs no reads and no timer exists.
   */
  function refreshAsks(): ReturnType<typeof readAsks> {
    const candidates = internals.live ? internals.live.askCandidates() : []
    const result = readAsks(ctx, Date.now(), candidates, internals.askCache)
    if (internals.capability) internals.capability.ask = { ok: result.ok, mode: result.mode, source: result.source }
    if (internals.live) internals.live.setAsks(result.rows, { mode: result.mode, source: result.source })
    return result
  }

  const services: RouteServices & ToolServices = {
    db: () => internals.db,
    live: () => internals.live,
    stream: () => internals.hub,
    capability: () => internals.capability as unknown as CapabilityLike,
    ask: refreshAsks,
    viewRev: () => (internals.live ? internals.live.viewRev : 0),
    anchorMode: () => internals.capability.anchor.mode,
    listPlans: listPlansNow,
    lastScan: () => internals.lastScan,
    listSessions: listSessionsNow,
    scan: (reason: string) => scanNow(reason) as unknown as SummaryLike,
    archiveNow,
    restore: restoreNow,
    lastArchive: () => internals.lastArchive || null,
    reprobeAnchor,
    config: () => cfgOf() as unknown as { allowModelStageMove?: boolean } & Record<string, unknown>,
    notifyWrite: () => {
      if (internals.live) internals.live.bump()
      if (internals.hub) internals.hub.broadcast()
      if (internals.poller) internals.poller.refresh().catch(() => {})
      if (internals.db) internals.waiters.wake(maxCursor(internals.db))
    },
    waitFor: (cursor, timeoutMs) => internals.waiters.wait(cursor, timeoutMs),
    proposalsEnabled: () => cfgOf().proposalsEnabled !== false,
    proposals: () => propose({ tasks: internals.live ? internals.live.snapshot().tasks : [] }),
    watchRows: () => (internals.watch ? internals.watch.rows : []),
    liveSessions: () => (internals.live
      ? internals.live.sessionSummary(internals.capability.anchor.mode)
      : { mode: 'absent', sessions: [] }),
    localeDir: path.join(PLUGIN_ROOT, 'locale'),
  }

  let disposeRoutes: () => void = () => {}
  let disposeTools: () => void = () => {}

  try {
    const cfg = cfgOf()
    internals.capability = await probeCapabilities(ctx, { baseUrl: anchorBaseUrl(ctx) })

    if (internals.capability.sqlite.ok) {
      try {
        internals.db = await openDb(cfg.dbPath)
        internals.capability.sqlite = { ...internals.capability.sqlite, path: cfg.dbPath }
        log('info', `账本就绪：${cfg.dbPath}`)
      } catch (error) {
        const typed = error as { code?: string; message?: string } | null
        internals.capability.sqlite = { ok: false, code: typed?.code || 'DB_OPEN_FAILED', reason: String(typed?.message ?? error) }
        internals.lastError = { code: 'DB_OPEN_FAILED', message: String(internals.capability.sqlite.reason), at: Date.now() }
        log('warn', '账本打开失败，看板降级', error)
      }
    } else {
      internals.lastError = { code: 'SQLITE_UNAVAILABLE', message: internals.capability.sqlite.reason || 'node:sqlite 不可用', at: Date.now() }
      log('warn', 'node:sqlite 不可用，看板降级')
    }

    internals.anchorClient = buildAnchorClient()

    if (internals.db) {
      const db = internals.db
      internals.live = createLiveView({ db, configReader })
      const live = internals.live
      internals.hub = createStreamHub({
        /* The SSE snapshot must carry `sessions` too: the client replaces its
           whole state from each frame, so a frame without it wipes the running
           strip and the header silently loses every live session. */
        getSnapshot: () => {
          /* Refresh before assembling: the frame must carry the same ask rows the
             cards and lane are about to be projected from. */
          try { refreshAsks() } catch { /* an ask read never breaks a frame */ }
          return {
            ...live.state({ includeEvents: false, capability: internals.capability }),
            sessions: live.sessionSummary(internals.capability.anchor.mode),
          }
        },
        throttleMs: cfg.streamThrottleMs,
        maxClients: cfg.sseMaxClients,
      })
      internals.poller = createProgressPoller({
        db,
        anchorClient: internals.anchorClient,
        intervalMs: 1000,
        onAnchors: (anchors) => {
          live.setAnchors(anchors)
          if (internals.watch) {
            internals.watch.setAnchors(anchors as unknown as Parameters<ExecutionWatch['setAnchors']>[0])
            internals.watch.sync()
          }
          live.bump()
          if (internals.hub) internals.hub.broadcast()
        },
      })
      internals.watch = createExecutionWatch({
        tasksProvider: () => live.snapshot().tasks as unknown as WatchTask[],
        anchorClient: internals.anchorClient,
      })
      internals.poller.start()
      /* The poller stops when no execution card is bound, which used to hide a
         running-but-unbound session entirely. The census reads the whole plane on
         its own slow timer so the header always knows what is running. */
      internals.census = createSessionCensus({
        anchorClient: internals.anchorClient,
        intervalMs: cfgOf().censusIntervalMs,
        onCensus: (rows) => {
          if (!internals.live) return
          internals.live.setCensus(rows)
          internals.live.bump()
          if (internals.hub) internals.hub.broadcast()
        },
      })
      internals.census.start()
      internals.census.refresh?.()?.catch(() => {})
    }

    try {
      disposeRoutes = registerRoutes({ webServer: ctx.webServer, services, log })
    } catch (error) {
      log('warn', '路由注册失败', error)
    }
    try {
      disposeTools = registerTools({ tools: ctx.tools, services, ctx, log })
    } catch (error) {
      log('warn', '工具注册失败', error)
    }

    if (internals.live && cfg.scanOnOpen) scanNow('open')
    if (internals.live && cfg.scanIntervalMs > 0) {
      internals.scanTimer = setInterval(() => scanNow('interval'), cfg.scanIntervalMs)
      if (typeof internals.scanTimer.unref === 'function') internals.scanTimer.unref()
    }

    ctx.effect!(() => () => {
      if (internals.scanTimer) {
        clearInterval(internals.scanTimer)
        internals.scanTimer = null
      }
      disposeRoutes()
      disposeTools()
      if (internals.census) {
        internals.census.dispose()
        internals.census = null
      }
      if (internals.watch) internals.watch.dispose()
      if (internals.waiters) internals.waiters.wake(Number.MAX_SAFE_INTEGER)
      if (internals.poller) internals.poller.dispose()
      if (internals.hub) internals.hub.dispose()
      closeDb(internals.db)
      internals.db = null
      internals.live = null
      internals.hub = null
    }, 'union-taskboard: lifecycle')
  } catch (error) {
    const typed = error as { code?: string; message?: string } | null
    internals.lastError = { code: typed?.code || 'APPLY_FAILED', message: String(typed?.message ?? error), at: Date.now() }
    log('warn', '启动失败', error)
  }
}
