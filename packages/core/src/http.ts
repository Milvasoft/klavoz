import type { ChatEvent, ChatRequest } from '@klavoz/protocol'
import type { ChatClient, ChatHandlers } from './types.js'

/** Calls the Klavoz server: JSON in, JSON out, with the public key as a bearer token. */
export class Api {
  constructor(private readonly base: string, private readonly key: string | undefined, private readonly fetcher: typeof fetch) {}

  url(path: string) {
    return `${this.base.replace(/\/+$/, '')}/v1${path}`
  }

  headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = {}
    if (json) h['Content-Type'] = 'application/json'
    if (this.key) h.Authorization = `Bearer ${this.key}`
    return h
  }

  async get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await this.fetcher(this.url(path), { method: 'GET', headers: this.headers(false), signal })
    return readJson<T>(response)
  }

  async post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.fetcher(this.url(path), { method: 'POST', headers: this.headers(true), body: JSON.stringify(body), signal })
    return readJson<T>(response)
  }

  /** POSTs and returns the raw response, for streams. */
  async stream(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const response = await this.fetcher(this.url(path), {
      method: 'POST',
      headers: { ...this.headers(true), Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal
    })
    if (!response.ok) throw new Error(await errorText(response))
    if (isPage(response.headers.get('content-type'))) throw new Error(notKlavoz(response))
    return response
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(await errorText(response))
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(notKlavoz(response))
  }
}

const isPage = (type: string | null) => !!type && type.includes('text/html')

/** Another app on that address often answers every path with its own page and a 200. */
function notKlavoz(response: Response): string {
  let where = ''
  try { where = ` at ${new URL(response.url).origin}` } catch { /* no address */ }
  return `There is no Klavoz server${where}: the answer is ${isPage(response.headers.get('content-type')) ? 'a web page' : 'not JSON'}. Check the server address.`
}

/** The server's error message ({ error } or { message }), else the status. */
async function errorText(response: Response): Promise<string> {
  let text = ''
  try { text = await response.text() } catch { /* no body */ }
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown }
    const message = typeof body.error === 'string' ? body.error : typeof body.message === 'string' ? body.message : ''
    if (message) return message
  } catch { /* not JSON */ }
  return (/^\s*</.test(text) ? '' : text.trim().slice(0, 200)) || `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
}

/**
 * Reads a text/event-stream body and calls onData with each event's data (multi-line data joined by \n). Comments and
 * fields other than data are ignored.
 */
export async function readEventStream(body: ReadableStream<Uint8Array>, onData: (data: string) => void): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []

  const line = (raw: string) => {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (text === '') {
      // A blank line ends the event.
      if (data.length) onData(data.join('\n'))
      data = []
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
  }

  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let index: number
    while ((index = buffer.indexOf('\n')) >= 0) {
      line(buffer.slice(0, index))
      buffer = buffer.slice(index + 1)
    }
  }
  buffer += decoder.decode()
  if (buffer) line(buffer)
  // A stream that ends without a blank line still delivers its last event.
  if (data.length) onData(data.join('\n'))
}

/** The headless chat client: POST /v1/chat, parse the event stream, call the handlers. */
export function createChatClient(api: Api, fill: (request: ChatRequest) => ChatRequest, onShowMe: (goal: string) => void): ChatClient {
  return {
    send(request: ChatRequest, handlers: ChatHandlers) {
      const controller = new AbortController()
      let finished = false
      const end = (fn: () => void) => { if (!finished) { finished = true; fn() } }

      const done = (async () => {
        try {
          const response = await api.stream('/chat', fill(request), controller.signal)
          if (!response.body) throw new Error('The server sent no stream.')
          await readEventStream(response.body, (data) => {
            if (finished) return
            let event: ChatEvent
            try { event = JSON.parse(data) as ChatEvent } catch { return }
            switch (event.type) {
              case 'delta': handlers.onDelta?.(event.text ?? ''); break
              case 'tool':
                if (event.name === 'show_me' && event.input?.goal) {
                  handlers.onTool?.(event.input)
                  onShowMe(event.input.goal)
                }
                break
              case 'done': end(() => handlers.onDone?.(event.metrics)); break
              case 'error': end(() => handlers.onError?.(event.message || 'Error')); break
            }
          })
          end(() => handlers.onDone?.())
        } catch (err) {
          // An abort is the caller's own stop: no error.
          if (controller.signal.aborted) { finished = true; return }
          end(() => handlers.onError?.(err instanceof Error ? err.message : String(err)))
        }
      })()

      return { abort: () => controller.abort(), done }
    }
  }
}
