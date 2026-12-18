import type { TourNextRequest } from '@klavoz/protocol'

/** Port name of a proxied request. */
export const FETCH_PORT = 'klavoz-fetch'

export interface ProxyRequest {
  url: string
  method: string
  headers: [string, string][]
  body?: string
}

export type ProxyReply =
  | { t: 'head'; status: number; statusText: string; headers: [string, string][] }
  | { t: 'chunk'; data: string }
  | { t: 'end' }
  | { t: 'error'; message: string }
  /** The extension has no host permission for the server: fetch from the page instead. */
  | { t: 'direct' }

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/**
 * Sends a request through the background service worker, which has host permission for the Klavoz server, so the
 * server does not need CORS for the page's origin and an https page can reach http://localhost. The body streams back
 * (the chat endpoint is text/event-stream).
 */
function proxyFetch(req: ProxyRequest, signal: AbortSignal | null | undefined, direct: () => Promise<Response>): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
      return
    }
    let port: chrome.runtime.Port
    try {
      port = chrome.runtime.connect({ name: FETCH_PORT })
    } catch {
      direct().then(resolve, reject)
      return
    }
    const encoder = new TextEncoder()
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    let settled = false
    let finished = false

    const fail = (err: Error) => {
      finished = true
      if (!settled) {
        settled = true
        reject(err)
      } else {
        try { controller?.error(err) } catch { /* closed */ }
      }
    }
    const onAbort = () => {
      try { port.disconnect() } catch { /* gone */ }
      fail(new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    port.onMessage.addListener((msg: ProxyReply) => {
      if (msg.t === 'direct') {
        settled = true
        finished = true
        signal?.removeEventListener('abort', onAbort)
        port.disconnect()
        direct().then(resolve, reject)
      } else if (msg.t === 'head') {
        const body = new ReadableStream<Uint8Array>({
          start(c) { controller = c },
          cancel() { try { port.disconnect() } catch { /* gone */ } }
        })
        const nullBody = msg.status === 204 || msg.status === 304
        settled = true
        const response = new Response(nullBody ? null : body, { status: msg.status, statusText: msg.statusText, headers: msg.headers })
        // A Response made here has no address; errors name the server with it.
        Object.defineProperty(response, 'url', { value: req.url })
        resolve(response)
      } else if (msg.t === 'chunk') {
        controller?.enqueue(encoder.encode(msg.data))
      } else if (msg.t === 'end') {
        finished = true
        signal?.removeEventListener('abort', onAbort)
        try { controller?.close() } catch { /* closed */ }
        port.disconnect()
      } else if (msg.t === 'error') {
        signal?.removeEventListener('abort', onAbort)
        fail(new TypeError(`Failed to fetch: ${msg.message}`))
        port.disconnect()
      }
    })
    port.onDisconnect.addListener(() => {
      if (!finished) fail(new TypeError('Failed to fetch: the extension connection closed'))
    })
    port.postMessage(req)
  })
}

export interface TourTap {
  /** Label of an element id in the last screen read of a tour. */
  labelOf(tourId: string, id: string | null): string | null
}

/**
 * The fetch the Klavoz instance uses: requests to the server go through the extension, and /v1/tour/next bodies are
 * read (never changed) so the Watch tab can show the target's label and each step's outcome.
 */
export function createExtensionFetch(
  serverBase: string,
  onOutcomes: (tourId: string, outcomes: (string | null)[]) => void
): { fetch: typeof fetch; tap: TourTap } {
  const labels = new Map<string, Map<string, string>>()
  const base = serverBase.replace(/\/+$/, '')

  const observe = (url: string, body: unknown) => {
    if (typeof body !== 'string' || !url.includes('/v1/tour/next')) return
    try {
      const req = JSON.parse(body) as TourNextRequest
      if (!req.tourId) return
      const map = new Map<string, string>()
      for (const el of req.screen?.elements ?? []) map.set(el.id, el.label)
      labels.set(req.tourId, map)
      if (labels.size > 20) labels.delete(labels.keys().next().value as string)
      if (Array.isArray(req.steps) && req.steps.length) onOutcomes(req.tourId, req.steps.map(s => s.outcome ?? null))
    } catch { /* not JSON */ }
  }

  const extFetch: typeof fetch = async (input, init) => {
    const url = urlOf(input)
    const body = init?.body ?? undefined
    observe(url, body)
    const direct = () => fetch(input, init)
    const sameServer = url === base || url.startsWith(`${base}/`)
    if (!sameServer || (body !== undefined && typeof body !== 'string') || input instanceof Request) return direct()
    const headers: [string, string][] = []
    new Headers(init?.headers).forEach((v, k) => headers.push([k, v]))
    return proxyFetch({ url, method: init?.method ?? 'GET', headers, body: body as string | undefined }, init?.signal, direct)
  }

  return {
    fetch: extFetch,
    tap: { labelOf: (tourId, id) => (id ? labels.get(tourId)?.get(id) ?? null : null) }
  }
}
