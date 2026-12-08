/**
 * Change-notification bus for read-only long polling. `wait(cursor, timeoutMs)`
 * resolves when `wake(cursor)` reports a cursor strictly greater than the one the
 * caller already saw, or when the timeout elapses. It carries no payload and
 * performs no I/O: the caller re-reads events after it resolves.
 *
 * @param options - `{setTimeoutImpl?, clearTimeoutImpl?}`
 * @returns `{wait, wake, size}`
 */
export function createWaiterBus(options = {}) {
  const waiters = new Set()
  const setTimer = options.setTimeoutImpl || setTimeout
  const clearTimer = options.clearTimeoutImpl || clearTimeout

  /**
   * @param cursor - the cursor the caller has already seen
   * @param timeoutMs - ceiling in milliseconds (0 means "answer immediately")
   * @returns `{timedOut, cursor}`
   */
  function wait(cursor, timeoutMs) {
    const since = Math.max(0, Number(cursor) || 0)
    const limit = Math.max(0, Number(timeoutMs) || 0)
    if (limit === 0) return Promise.resolve({ timedOut: true, cursor: since })
    return new Promise(resolve => {
      const waiter = { cursor: since, resolve, timer: null }
      waiter.timer = setTimer(() => {
        waiters.delete(waiter)
        resolve({ timedOut: true, cursor: since })
      }, limit)
      if (waiter.timer && typeof waiter.timer.unref === 'function') waiter.timer.unref()
      waiters.add(waiter)
    })
  }

  /** Resolve every waiter whose cursor is older than `cursor`. Returns the count. */
  function wake(cursor) {
    const at = Math.max(0, Number(cursor) || 0)
    let fired = 0
    for (const waiter of [...waiters]) {
      if (at <= waiter.cursor) continue
      waiters.delete(waiter)
      clearTimer(waiter.timer)
      waiter.resolve({ timedOut: false, cursor: at })
      fired += 1
    }
    return fired
  }

  return { wait, wake, get size() { return waiters.size } }
}
