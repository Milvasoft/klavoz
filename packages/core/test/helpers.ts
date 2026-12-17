/** A fake fetch: routes by path, records every call with its parsed body. */
export interface Call { url: string; method: string; body: any; headers: Record<string, string> }

export type Route = (body: any, call: Call) => unknown | Response | Promise<unknown>

export function jsonResponse(value: unknown, status = 200): Response {
  const text = JSON.stringify(value)
  return { ok: status < 400, status, statusText: '', headers: new Headers(), json: async () => JSON.parse(text), text: async () => text, body: null } as unknown as Response
}

export function streamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c))
      controller.close()
    }
  })
  return { ok: true, status: 200, statusText: '', headers: new Headers({ 'content-type': 'text/event-stream' }), body, text: async () => chunks.join('') } as unknown as Response
}

export function sse(events: unknown[]): string[] {
  return events.map(e => `data: ${JSON.stringify(e)}\n\n`)
}

export function fakeFetch(routes: Record<string, Route>) {
  const calls: Call[] = []
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    const path = new URL(url).pathname
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    const call: Call = { url, method: init.method ?? 'GET', body, headers: (init.headers ?? {}) as Record<string, string> }
    calls.push(call)
    const route = routes[path]
    if (!route) return jsonResponse({ error: `no route ${path}` }, 404)
    const result = await route(body, call)
    if (result && typeof result === 'object' && 'ok' in (result as object) && 'status' in (result as object)) return result as Response
    return jsonResponse(result)
  }) as typeof fetch
  return { fetch: fn, calls, of: (path: string) => calls.filter(c => new URL(c.url).pathname === path) }
}

export const metrics = { modelMs: 10, inputTokens: 100, outputTokens: 20, cost: 0.0001, model: 'mock/model', inventedTarget: false }
