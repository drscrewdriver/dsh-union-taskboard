/**
 * The client half's host-facing shapes. The host's React runtime is not a compile
 * dependency (it arrives through `__ModuleLoader__.load({factory(require)})`), so
 * it is declared structurally here — the same choice the host half makes in
 * `src/host.ts`. The `any` holes are the host boundary, not the board logic:
 * components and helpers live in typed modules.
 */
import type { RenderNode } from './lanes.js'

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ReactRuntime {
  createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: any[]) => RenderNode
  useState: (initial?: any) => [any, (next?: any) => void]
  useEffect: (effect: any, deps?: any) => void
  useRef: (initial?: any) => { current: any }
  useCallback: (fn: any, deps?: any) => any
}

export interface ModuleSpec {
  id: string
  factory: (require: (name: string) => unknown) => unknown
}

export interface LoaderWindow {
  __ModuleLoader__: { load: (spec: ModuleSpec) => void }
  addEventListener?: (type: string, listener: (event: any) => void) => void
  removeEventListener?: (type: string, listener: (event: any) => void) => void
  __dshSessionsOpen?: (sessionId: string) => void
}

export interface HostSlots {
  inject: (seat: string, register: () => () => void) => () => void
  register: (definition: Record<string, unknown>, component: (props: any) => RenderNode) => () => void
}

export interface LocaleService {
  register: (namespace: string, dictionary: Record<string, Record<string, string>>) => () => void
  bind: (namespace: string) => (key: string) => string
}

export interface HostContext {
  effect: (factory: () => (() => void) | void, label?: string) => void
  get: (name: string) => any
  slot?: HostSlots
  slots?: HostSlots
  locale: LocaleService
  layout?: { selectPanel?: (id: string | null) => void }
}

export interface PlanSnapshot {
  ok?: boolean
  tasksTotal?: number | string | null
  tasksDone?: number | string | null
  checklistTotal?: number | string | null
  checklistDone?: number | string | null
  currentPhase?: string
}

export interface StageBuckets {
  byStage?: Record<string, Array<{ id: string }>>
  relocated?: string[]
}

export interface BoardState {
  ok?: boolean
  cursor?: number
  viewRev?: number
  tasks?: any[]
  stages?: StageBuckets
  execution?: { sessions?: any[]; stalled?: any[] }
  parked?: { stalled?: any[] }
  sessions?: { running?: any[] }
  capability?: { sqlite?: { ok?: boolean }; anchor?: { mode?: string } }
  plans?: { plans?: unknown[] }
  asks?: { count?: number }
}
