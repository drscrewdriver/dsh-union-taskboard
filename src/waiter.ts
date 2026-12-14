/**
 * Change-notification bus for read-only long polling. `wait(cursor, timeoutMs)`
 * resolves when `wake(cursor)` reports a cursor strictly greater than the one the
 * caller already saw, or when the timeout elapses. It carries no payload and
 * performs no I/O: the caller re-reads events after it resolves.
 */

export interface WaiterBusOptions {
  setTimeoutImpl?: typeof setTimeout
  clearTimeoutImpl?: typeof clearTimeout
}

export interface WaitResult {
  timedOut: boolean
  cursor: number
}

export interface WaiterBus {
  wait(cursor: number | string | null | undefined, timeoutMs: number | string | null | undefined): Promise<WaitResult>
  wake(cursor: number | string | null | undefined): number
  readonly size: number
}

interface Waiter {
  cursor: number
  resolve: (result: WaitResult) => void
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * @param options - injectable timer globals (tests replace the clock)
 * @returns `{wait, wake, size}`
 */
export function createWaiterBus(options: WaiterBusOptions = {}): WaiterBus {
  const waiters = new Set<Waiter>()
  const setTimer = options.setTimeoutImpl || setTimeout
  const clearTimer = options.clearTimeoutImpl || clearTimeout

  /**
   * @param cursor - the cursor the caller has already seen
   * @param timeoutMs - ceiling in milliseconds (0 means "answer immediately")
   * @returns `{timedOut, cursor}`
   */
  function wait(cursor: number | string | null | undefined, timeoutMs: number | string | null | undefined): Promise<WaitResult> {
    const since = Math.max(0, Number(cursor) || 0)
    const limit = Math.max(0, Number(timeoutMs) || 0)
    if (limit === 0) return Promise.resolve({ timedOut: true, cursor: since })
    return new Promise<WaitResult>(resolve => {
      const waiter: Waiter = { cursor: since, resolve, timer: null }
      waiter.timer = setTimer(() => {
        waiters.delete(waiter)
        resolve({ timedOut: true, cursor: since })
      }, limit)
      if (waiter.timer && typeof waiter.timer.unref === 'function') waiter.timer.unref()
      waiters.add(waiter)
    })
  }

  /** Resolve every waiter whose cursor is older than `cursor`. Returns the count. */
  function wake(cursor: number | string | null | undefined): number {
    const at = Math.max(0, Number(cursor) || 0)
    let fired = 0
    for (const waiter of [...waiters]) {
      if (at <= waiter.cursor) continue
      waiters.delete(waiter)
      if (waiter.timer) clearTimer(waiter.timer)
      waiter.resolve({ timedOut: false, cursor: at })
      fired += 1
    }
    return fired
  }

  return { wait, wake, get size() { return waiters.size } }
}
