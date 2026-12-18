import type { AppKnowledge, ChatMessage, TourNextRequest, showMeTool } from '@klavoz/protocol'

/** A tool the chat model may call; today only show_me. */
export type ChatTool = typeof showMeTool

export interface CompleteRequest {
  /** The provider's own model name (without the provider prefix). */
  model: string
  system: string
  prompt: string
  maxTokens: number
  temperature?: number
  /** How much a thinking model should think, where the provider supports it: a tour step needs a quick answer. */
  effort?: 'low' | 'medium' | 'high'
  /** Ask for a JSON object answer where the provider supports it. */
  json?: boolean
  signal?: AbortSignal
  /** The structured tour request behind the prompt, for providers that read it (the mock). */
  tour?: TourNextRequest
  /** What the server knows about the app, for providers that read it (the mock). */
  knowledge?: AppKnowledge | null
}

export interface Completion {
  text: string
  inputTokens: number | null
  outputTokens: number | null
  model: string
}

export interface StreamRequest {
  model: string
  system: string
  messages: ChatMessage[]
  tools?: ChatTool[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export type StreamChunk =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; input: Record<string, unknown> }
  | { type: 'usage'; inputTokens: number | null; outputTokens: number | null }

/** A model provider: one call for a tour step, one streamed call for the chat. */
export interface KlavozProvider {
  readonly name: string
  complete(request: CompleteRequest): Promise<Completion>
  stream(request: StreamRequest): AsyncIterable<StreamChunk>
}

/** A provider call that failed; status is the upstream HTTP status when there was one. */
export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'ProviderError'
  }
}

export function env(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  const v = p?.env?.[name]
  return v?.trim() ? v.trim() : undefined
}

export const trimSlash = (url: string) => url.replace(/\/+$/, '')

/** POSTs JSON and throws a ProviderError on a non-2xx answer (without echoing request headers). */
export async function postJson(provider: string, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ProviderError(`${provider}: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 300) } catch { /* ignore */ }
    throw new ProviderError(`${provider} answered ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
  }
  return response
}

/** Reads a server-sent event stream. */
export async function* readSse(body: ReadableStream<Uint8Array> | null): AsyncGenerator<{ event: string; data: string }> {
  if (!body) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let event = ''
  let data: string[] = []
  let finished = false

  function* line(raw: string): Generator<{ event: string; data: string }> {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (text === '') {
      if (data.length) yield { event, data: data.join('\n') }
      event = ''
      data = []
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let i: number
      while ((i = buffer.indexOf('\n')) >= 0) {
        const raw = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        yield* line(raw)
      }
    }
    buffer += decoder.decode()
    if (buffer) yield* line(buffer)
    yield* line('')
    finished = true
  } finally {
    if (!finished) reader.cancel().catch(() => undefined)
    else reader.releaseLock()
  }
}

export function parseJson(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

export function toolInput(text: string): Record<string, unknown> {
  const v = parseJson(text.trim() || '{}')
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

export const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

/** Settings some models refuse, and how their error names them. */
const OPTIONAL: Array<[field: string, named: RegExp]> = [
  ['temperature', /temperature/i],
  ['output_config', /output_config|effort/i],
  ['reasoning_effort', /reasoning_effort|effort/i],
  ['response_format', /response_format/i]
]

/**
 * postJson for models that differ in what they accept: newer ones refuse temperature, older ones refuse effort. A 400 that
 * names such a setting is sent again without it, and the model is remembered, so only the first call pays for it.
 */
export function adaptivePost(provider: string, url: () => string, headers: () => Record<string, string>) {
  const refused = new Map<string, Set<string>>()
  return async (body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> => {
    const model = String(body.model)
    const known = refused.get(model) ?? new Set<string>()
    const send = { ...body }
    for (const field of known) delete send[field]
    for (;;) {
      try { return await postJson(provider, url(), headers(), send, signal) } catch (e) {
        if (!(e instanceof ProviderError) || e.status !== 400) throw e
        const field = OPTIONAL.find(([f, named]) => f in send && named.test(e.message))?.[0]
        if (!field) throw e
        delete send[field]
        known.add(field)
        refused.set(model, known)
      }
    }
  }
}
