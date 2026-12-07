/**
 * Server-sent events hub. One frame type for now: a full snapshot. Frames are
 * throttled per hub, not per client, so a burst of ledger writes collapses into
 * one write and clients never see more than `1/throttleMs` frames.
 *
 * @param options - `{getSnapshot, throttleMs?, maxClients?, heartbeatMs?, now?}`
 * @returns `{addClient, broadcast, clientCount, dispose}`
 */
export function createStreamHub(options = {}) {
  const getSnapshot = options.getSnapshot
  const throttleMs = Math.max(100, Number(options.throttleMs) || 800)
  const maxClients = Math.max(0, Number(options.maxClients ?? 8))
  const heartbeatMs = Math.max(1000, Number(options.heartbeatMs) || 15000)
  const now = options.now || Date.now
  const clients = new Set()
  let flushTimer = null
  let lastFlush = 0
  let heartbeat = null

  function frame(type, payload) {
    return `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`
  }

  function writeAll(payload) {
    const text = frame('snapshot', payload)
    for (const client of clients) {
      if (client.closed) continue
      try {
        client.res.write(text)
      } catch {
        drop(client)
      }
    }
    lastFlush = now()
  }

  function drop(client) {
    if (!client || client.closed) return
    client.closed = true
    clients.delete(client)
    try { client.res.end() } catch { /* the socket is already gone */ }
    if (clients.size === 0) stopHeartbeat()
  }

  function startHeartbeat() {
    if (heartbeat) return
    heartbeat = setInterval(() => {
      for (const client of clients) {
        if (client.closed) continue
        try { client.res.write(': ping\n\n') } catch { drop(client) }
      }
    }, heartbeatMs)
    if (typeof heartbeat.unref === 'function') heartbeat.unref()
  }

  function stopHeartbeat() {
    if (!heartbeat) return
    clearInterval(heartbeat)
    heartbeat = null
  }

  function schedule() {
    if (flushTimer) return
    const wait = Math.max(0, throttleMs - (now() - lastFlush))
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (clients.size === 0) return
      try {
        writeAll(getSnapshot())
      } catch {
        // A snapshot failure must not take down the whole hub; the next bump retries.
      }
    }, wait)
    if (typeof flushTimer.unref === 'function') flushTimer.unref()
  }

  return {
    /**
     * Attach one SSE response. Returns null when the client cap is reached.
     * @param res - node response
     * @param request - node request (used for close cleanup)
     * @returns `{close}` or null
     */
    addClient(res, request) {
      if (clients.size >= maxClients) return null
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write('retry: 5000\n\n')
      const client = { res, closed: false }
      clients.add(client)
      try {
        res.write(frame('snapshot', getSnapshot()))
      } catch {
        drop(client)
        return null
      }
      lastFlush = now()
      startHeartbeat()
      const onClose = () => drop(client)
      if (request && typeof request.on === 'function') request.on('close', onClose)
      return {
        close: () => {
          if (request && typeof request.off === 'function') request.off('close', onClose)
          drop(client)
        },
      }
    },
    /** Notify clients; throttled to one frame per `throttleMs`. */
    broadcast() {
      if (clients.size === 0) return
      schedule()
    },
    get clientCount() {
      return clients.size
    },
    /** Close every client and stop timers. */
    dispose() {
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      for (const client of [...clients]) drop(client)
      stopHeartbeat()
    },
  }
}
