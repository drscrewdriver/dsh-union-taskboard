/** Constants and host-context state shared by the client modules. */
export const NS = 'unionTaskboard'
export const API = '/union-taskboard'
export const STYLE_ID = 'dsh-union-taskboard-style'
export const STAGES: readonly string[] = ['requirements', 'plan', 'execution', 'parked', 'done']
export const POLL_MS = 5000
/* 插件页入口：导航行 id / main key / 面板 id 同值；order 8 落在官方「插件」(0) 与「自动化任务」(10) 之间。 */
export const PANEL_ID = 'union-taskboard'
export const ENTRY_ORDER = 8
export const PANEL_SEAT = 'sidebar.panellist'
export const MAIN_SEAT = 'main'

/* 宿主 ctx：双击打开会话需要它，模块加载时还没有，只能等 apply 拿到。 */
let hostCtx: unknown = null
export function setHostCtx(next: unknown): void { hostCtx = next }
export function getHostCtx(): unknown { return hostCtx }

let translate: (key: string) => string = (key) => key
export function setTranslate(next: (key: string) => string): void { translate = next }
export function t(key: string): string { return translate(key) }

/** GET the board state; a non-2xx answer is an error, never a silent empty view. */
export async function fetchState(cursor: unknown): Promise<unknown> {
  const query = cursor ? '?cursor=' + encodeURIComponent(String(cursor)) : ''
  const response = await fetch(API + '/state' + query, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error('state ' + response.status)
  return await response.json()
}
