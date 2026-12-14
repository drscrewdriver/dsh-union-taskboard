import os from 'node:os'
import path from 'node:path'

/** Normalized settings: every ref already unwrapped, every path absolute. */
export interface NormalizedConfig {
  dbPath: string
  scanOnOpen: boolean
  scanIntervalMs: number
  streamThrottleMs: number
  proposalsEnabled: boolean
  allowModelStageMove: boolean
  maxCards: number
  archiveAfterDays: number
  censusIntervalMs: number
  sseMaxClients: number
}

/** A live settings leaf: the settings card injects these instead of plain values. */
interface ValueRef {
  get(): unknown
}

/**
 * Deployment defaults. Every value is overridable from cordis.yml / the settings card.
 * The key order is part of the public surface (the settings card renders in it).
 */
export const DEFAULT_CONFIG: Readonly<NormalizedConfig> = Object.freeze({
  dbPath: '',
  scanOnOpen: true,
  scanIntervalMs: 0,
  streamThrottleMs: 800,
  proposalsEnabled: true,
  allowModelStageMove: true,
  maxCards: 500,
  archiveAfterDays: 30,
  censusIntervalMs: 10000,
  sseMaxClients: 8,
})

/** `$DSH_HOME` or `~/.dsh`; the same base the host uses for plugin state. */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env && typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return raw || path.join(os.homedir(), '.dsh')
}

/** Default ledger location: `$DSH_HOME/union-taskboard/board.sqlite`. */
export function defaultDbPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(dshHome(env), 'union-taskboard', 'board.sqlite')
}

/**
 * Unwrap a live settings ref. The settings card injects `.volatile()` leaves as
 * refs exposing `get()`; plain values pass through untouched.
 * @param value - configured value or live ref
 * @param fallback - value used when the ref is empty
 * @returns the current plain value
 */
export function readValue(value: unknown, fallback: unknown): unknown {
  let resolved: unknown = value
  if (resolved && typeof resolved === 'object' && typeof (resolved as ValueRef).get === 'function') {
    try {
      resolved = (resolved as ValueRef).get()
    } catch {
      return fallback
    }
  }
  if (resolved === undefined || resolved === null) return fallback
  return resolved
}

function readInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(readValue(value, fallback))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

function readBool(value: unknown, fallback: boolean): boolean {
  const v = readValue(value, fallback)
  return typeof v === 'boolean' ? v : Boolean(v)
}

/**
 * Normalize a raw cordis Config object into plain, absolute-value settings.
 * Unknown keys are ignored here; this module is the single reader so the
 * defaults never drift from `cordis.patch.yml`.
 * @param raw - config object as handed to apply()
 * @param env - environment used to resolve the default DB path
 * @returns normalized settings
 */
export function normalizeConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): NormalizedConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const rawDbPath = String(readValue(src.dbPath, '') ?? '').trim()
  return {
    dbPath: rawDbPath ? path.resolve(rawDbPath) : defaultDbPath(env),
    scanOnOpen: readBool(src.scanOnOpen, DEFAULT_CONFIG.scanOnOpen),
    scanIntervalMs: readInt(src.scanIntervalMs, DEFAULT_CONFIG.scanIntervalMs, 0, 3_600_000),
    streamThrottleMs: readInt(src.streamThrottleMs, DEFAULT_CONFIG.streamThrottleMs, 100, 60_000),
    proposalsEnabled: readBool(src.proposalsEnabled, DEFAULT_CONFIG.proposalsEnabled),
    allowModelStageMove: readBool(src.allowModelStageMove, DEFAULT_CONFIG.allowModelStageMove),
    maxCards: readInt(src.maxCards, DEFAULT_CONFIG.maxCards, 1, 10_000),
    archiveAfterDays: readInt(src.archiveAfterDays, DEFAULT_CONFIG.archiveAfterDays, 0, 3650),
    censusIntervalMs: readInt(src.censusIntervalMs, DEFAULT_CONFIG.censusIntervalMs, 1000, 600_000),
    sseMaxClients: readInt(src.sseMaxClients, DEFAULT_CONFIG.sseMaxClients, 0, 64),
  }
}

/** Re-read settings on every call so the settings card takes effect without a restart. */
export function createConfigReader(
  raw: unknown,
  env: NodeJS.ProcessEnv = process.env,
): { get(): NormalizedConfig } {
  return { get: () => normalizeConfig(raw, env) }
}
