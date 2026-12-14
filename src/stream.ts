/**
 * Server-sent events hub. One frame type for now: a full snapshot. Frames are
 * throttled per hub, not per client, so a burst of ledger writes collapses into
 * one write and clients never see more than `1/throttleMs` frames.
 */

/** The response surface the hub writes to (the host route hands a node response). */
export interface SseResponseLike {
  writeHead(status: number, headers: Record<string, string>): void
  write(chunk: string): unknown
  end(): void
}

/** The request surface used for close cleanup; both hooks are optional. */
export interface SseRequestLike {
  on?: (event: string, listener: () => void) => unknown
  off?: (event: string, listener: () => void) => unknown
}

export interface StreamHubOptions {
  getSnapshot?: () => unknown
  throttleMs?: number | string | null
  maxClients?: number | string | null
  heartbeatMs?: number | string | null
  now?: () => number
}

interface StreamClient {
  res: SseResponseLike
  closed: boolean
}

export interface StreamClientHandle {
  close: () => void
}

export interface StreamHub {
  addClient(res: SseResponseLike, request?: SseRequestLike | null): StreamClientHandle | null
  broadcast(): void
  readonly clientCount: number
  dispose(): void
}

/**
 * @param options - `{getSnapshot, throttleMs?, maxClients?, heartbeatMs?, now?}`
 * @returns `{addClient, broadcast, clientCount, dispose}`
 */
export function createStreamHub(options: StreamHubOptions = {}): StreamHub {
  const getSnapshot = options.getSnapshot
  const throttleMs = Math.max(100, Number(options.throttleMs) || 800)
  const maxClients = Math.max(0, Number(options.maxClients ?? 8))
  const heartbeatMs = Math.max(1000, Number(options.heartbeatMs) || 15000)
  const now = options.now || Date.now
  const clients = new Set<StreamClient>()
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let lastFlush = 0
  let heartbeat: ReturnType<typeof setInterval> | null = null

  function frame(type: string, payload: unknown): string {
    return `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`
  }

  function writeAll(payload: unknown): void {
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

  function drop(client: StreamClient | null | undefined): void {
    if (!client || client.closed) return
    client.closed = true
    clients.delete(client)
    try { client.res.end() } catch { /* the socket is already gone */ }
    if (clients.size === 0) stopHeartbeat()
  }

  function startHeartbeat(): void {
    if (heartbeat) return
    heartbeat = setInterval(() => {
      for (const client of clients) {
        if (client.closed) continue
        try { client.res.write(': ping\n\n') } catch { drop(client) }
      }
    }, heartbeatMs)
    if (typeof heartbeat.unref === 'function') heartbeat.unref()
  }

  function stopHeartbeat(): void {
    if (!heartbeat) return
    clearInterval(heartbeat)
    heartbeat = null
  }

  function schedule(): void {
    if (flushTimer) return
    const wait = Math.max(0, throttleMs - (now() - lastFlush))
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (clients.size === 0) return
      try {
        writeAll(getSnapshot ? getSnapshot() : null)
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
    addClient(res: SseResponseLike, request?: SseRequestLike | null): StreamClientHandle | null {
      if (clients.size >= maxClients) return null
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write('retry: 5000\n\n')
      const client: StreamClient = { res, closed: false }
      clients.add(client)
      try {
        res.write(frame('snapshot', getSnapshot ? getSnapshot() : null))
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
    broadcast(): void {
      if (clients.size === 0) return
      schedule()
    },
    get clientCount(): number {
      return clients.size
    },
    /** Close every client and stop timers. */
    dispose(): void {
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      for (const client of [...clients]) drop(client)
      stopHeartbeat()
    },
  }
}
