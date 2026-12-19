import { afterEach, describe, expect, it, vi } from 'vitest'
import { showMeTool } from '@klavoz/protocol'
import { anthropicProvider, createKlavozServer, openaiProvider, providersFromEnv } from '../src/index.js'
import type { StreamChunk } from '../src/index.js'
import { post, silent, sseResponse, tourRequest } from './helpers.js'

async function collect(it: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const c of it) out.push(c)
  return out
}

const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`

afterEach(() => vi.unstubAllGlobals())

describe('anthropic', () => {
  it('parses a streamed answer with text, a split tool call and usage', async () => {
    const body = [
      ev('message_start', { type: 'message_start', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 321, output_tokens: 1 } } }),
      ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me ' } }),
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'show you.' } }),
      ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
      ev('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'show_me', input: {} } }),
      ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"goal": "add a ' } }),
      ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'contact"}' } }),
      ev('content_block_stop', { type: 'content_block_stop', index: 1 }),
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 42 } }),
      ev('message_stop', { type: 'message_stop' })
    ].join('')
    // Cut the body at awkward places, inside lines and events.
    const pieces = [body.slice(0, 37), body.slice(37, 400), body.slice(400, 401), body.slice(401)]
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => sseResponse(pieces))
    vi.stubGlobal('fetch', fetch)

    const p = anthropicProvider({ apiKey: 'sk-test', baseUrl: 'https://anthropic.test/' })
    const chunks = await collect(p.stream({ model: 'claude-haiku-5-5', system: 'sys', messages: [{ role: 'user', content: 'how?' }], tools: [showMeTool], maxTokens: 500 }))
    expect(chunks).toEqual([
      { type: 'delta', text: 'Let me ' },
      { type: 'delta', text: 'show you.' },
      { type: 'tool', name: 'show_me', input: { goal: 'add a contact' } },
      { type: 'usage', inputTokens: 321, outputTokens: 42 }
    ])
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://anthropic.test/v1/messages')
    const headers = init.headers as Record<string, string>
    expect(headers['x-api-key']).toBe('sk-test')
    expect(headers['anthropic-version']).toBe('2023-06-01')
    const sent = JSON.parse(init.body as string)
    expect(sent).toMatchObject({ model: 'claude-haiku-5-5', system: 'sys', stream: true, max_tokens: 500, tools: [showMeTool.anthropic] })
  })

  it('handles CRLF line endings and completes a JSON step', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse([
      'event: message_start\r\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\r\n\r\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\r\n\r\n'
    ])))
    const chunks = await collect(anthropicProvider({ apiKey: 'k' }).stream({ model: 'm', system: '', messages: [{ role: 'user', content: 'x' }] }))
    expect(chunks).toEqual([{ type: 'delta', text: 'ok' }, { type: 'usage', inputTokens: 5, outputTokens: null }])

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ model: 'claude-haiku-5-5', content: [{ type: 'text', text: '{"target":"e1"}' }], usage: { input_tokens: 10, output_tokens: 3 } })))
    const c = await anthropicProvider({ apiKey: 'k' }).complete({ model: 'claude-haiku-5-5', system: 's', prompt: 'p', maxTokens: 600, temperature: 0, json: true })
    expect(c).toEqual({ text: '{"target":"e1"}', inputTokens: 10, outputTokens: 3, model: 'claude-haiku-5-5' })
  })

  it('caches the instructions and counts what the cache served', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 100, output_tokens: 3, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } }))
    vi.stubGlobal('fetch', fetch)
    const c = await anthropicProvider({ apiKey: 'k' }).complete({ model: 'm', system: 's', prompt: 'p', maxTokens: 600 })
    expect(c).toMatchObject({ inputTokens: 1100, billedInputTokens: 200 })
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).system).toEqual([{ type: 'text', text: 's', cache_control: { type: 'ephemeral' } }])
  })

  it('throws on an upstream error status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"bad key"}}', { status: 401 })))
    await expect(anthropicProvider({ apiKey: 'k' }).complete({ model: 'm', system: '', prompt: '', maxTokens: 1 })).rejects.toThrow(/401/)
  })
})

describe('openai', () => {
  const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`

  it('parses text deltas, a split tool call and usage', async () => {
    const body = [
      chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] }),
      chunk({ choices: [{ index: 0, delta: { content: 'Let me ' } }] }),
      chunk({ choices: [{ index: 0, delta: { content: 'show you.' } }] }),
      chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'show_me', arguments: '' } }] } }] }),
      chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"goal":"add ' } }] } }] }),
      chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: 'a deal"}' } }] } }] }),
      chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }),
      chunk({ choices: [], usage: { prompt_tokens: 210, completion_tokens: 33 } }),
      'data: [DONE]\n\n'
    ].join('')
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => sseResponse([body.slice(0, 99), body.slice(99, 250), body.slice(250)]))
    vi.stubGlobal('fetch', fetch)

    const p = openaiProvider({ apiKey: 'sk-o' })
    const chunks = await collect(p.stream({ model: 'gpt-x', system: 'sys', messages: [{ role: 'user', content: 'how?' }], tools: [showMeTool] }))
    expect(chunks).toEqual([
      { type: 'delta', text: 'Let me ' },
      { type: 'delta', text: 'show you.' },
      { type: 'tool', name: 'show_me', input: { goal: 'add a deal' } },
      { type: 'usage', inputTokens: 210, outputTokens: 33 }
    ])
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-o')
    const sent = JSON.parse(init.body as string)
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true }, tools: [showMeTool.openai] })
    expect(sent.messages[0]).toEqual({ role: 'system', content: 'sys' })
  })

  it('completes in JSON mode against a compatible server', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ model: 'llama3', choices: [{ message: { content: '{"text":"hi"}' } }], usage: { prompt_tokens: 7, completion_tokens: 2 } }))
    vi.stubGlobal('fetch', fetch)
    const p = openaiProvider({ name: 'ollama', baseUrl: 'http://localhost:11434/v1/' })
    const c = await p.complete({ model: 'llama3', system: 's', prompt: 'p', maxTokens: 600, temperature: 0, json: true })
    expect(c).toEqual({ text: '{"text":"hi"}', inputTokens: 7, outputTokens: 2, model: 'llama3' })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('http://localhost:11434/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBeUndefined()
    expect(JSON.parse(init.body as string)).toMatchObject({ response_format: { type: 'json_object' }, max_tokens: 600, temperature: 0 })
  })
})

describe('settings a model refuses', () => {
  const refusing = (words: string) => vi.fn(async (_u: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    const bad = words.split(',').find(w => w in body)
    return bad
      ? new Response(JSON.stringify({ error: { message: `\`${bad}\` is deprecated for this model.` } }), { status: 400 })
      : new Response(JSON.stringify({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{}' }], choices: [{ message: { content: '{}' } }] }))
  })
  const ask = { model: 'm', system: 's', prompt: 'p', maxTokens: 10, temperature: 0, effort: 'low' as const }

  it('are dropped once and remembered for the model', async () => {
    const fetch = refusing('temperature,output_config')
    vi.stubGlobal('fetch', fetch)
    const p = anthropicProvider({ apiKey: 'k' })
    expect((await p.complete(ask)).text).toBe('{}')
    expect(fetch).toHaveBeenCalledTimes(3)
    await p.complete(ask)
    expect(fetch).toHaveBeenCalledTimes(4)
    await p.complete({ ...ask, model: 'other' })
    expect(fetch).toHaveBeenCalledTimes(7)
  })
  it('work the same on OpenAI', async () => {
    const fetch = refusing('temperature,reasoning_effort')
    vi.stubGlobal('fetch', fetch)
    expect((await openaiProvider({ apiKey: 'k' }).complete(ask)).text).toBe('{}')
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('other errors are not repeated', async () => {
    const fetch = vi.fn(async () => new Response('{"error":{"message":"messages: too long"}}', { status: 400 }))
    vi.stubGlobal('fetch', fetch)
    await expect(anthropicProvider({ apiKey: 'k' }).complete(ask)).rejects.toThrow(/too long/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('a refusal in the chat is an error, not an empty answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse([ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 1 } })])))
    await expect(collect(anthropicProvider({ apiKey: 'k' }).stream({ model: 'm', system: '', messages: [{ role: 'user', content: 'x' }] }))).rejects.toThrow(/declined/)
  })
})

describe('providers by name', () => {
  const answer = () => vi.fn(async (_u: string, _i: RequestInit) => Response.json({ choices: [{ message: { content: '{"text":"Open it","target":null}' } }] }))
  const step = (model: string, env: Record<string, string>) => {
    const server = createKlavozServer({ providers: providersFromEnv(env), models: [{ id: model, label: 'M', provider: '' }], logger: silent })
    return server.fetch(post('/v1/tour/next', tourRequest()))
  }

  it.each([
    ['gemini/g', { GEMINI_API_KEY: 'k' }, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'authorization', 'Bearer k'],
    ['groq/openai/gpt-oss-20b', { GROQ_API_KEY: 'k' }, 'https://api.groq.com/openai/v1/chat/completions', 'authorization', 'Bearer k'],
    ['azure/my-deployment', { AZURE_OPENAI_API_KEY: 'k', AZURE_OPENAI_ENDPOINT: 'https://me.openai.azure.com/' }, 'https://me.openai.azure.com/openai/v1/chat/completions', 'api-key', 'k'],
    ['bedrock/m', { AWS_BEARER_TOKEN_BEDROCK: 'k', AWS_REGION: 'eu-west-1' }, 'https://bedrock-mantle.eu-west-1.api.aws/v1/chat/completions', 'authorization', 'Bearer k'],
    ['ollama/llama', { KLAVOZ_COMPATIBLE_URL: 'http://localhost:11434/v1' }, 'http://localhost:11434/v1/chat/completions', 'authorization', undefined]
  ])('%s', async (model, env, url, header, value) => {
    const fetch = answer()
    vi.stubGlobal('fetch', fetch)
    expect((await step(model, env as Record<string, string>)).status).toBe(200)
    const [sentTo, init] = fetch.mock.calls[0]
    expect(sentTo).toBe(url)
    expect((init.headers as Record<string, string>)[header]).toBe(value)
    expect(JSON.parse(init.body as string).model).toBe(model.slice(model.indexOf('/') + 1))
  })

  it('renames the length limit and drops tools where a model refuses them', async () => {
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string)
      if ('max_tokens' in body) return new Response("Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.", { status: 400 })
      if ('tools' in body) return new Response('this model does not support tools', { status: 400 })
      return sseResponse(['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'])
    })
    vi.stubGlobal('fetch', fetch)
    const p = openaiProvider({ name: 'x', baseUrl: 'http://x/v1' })
    const ask = { model: 'm', system: '', messages: [{ role: 'user' as const, content: 'x' }], tools: [showMeTool], maxTokens: 9 }
    expect((await collect(p.stream(ask)))[0]).toEqual({ type: 'delta', text: 'hi' })
    expect(fetch).toHaveBeenCalledTimes(3)
    await collect(p.stream(ask))
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(JSON.parse(fetch.mock.calls[3][1].body as string)).toMatchObject({ max_completion_tokens: 9 })
  })

  it('keeps the reasoning of an open model out of the answer', async () => {
    const parts = ['<th', 'ink>plan', '</think>\n\nHel', 'lo']
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(parts.map(content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`))))
    const chunks = await collect(openaiProvider({ name: 'x', baseUrl: 'http://x/v1' }).stream({ model: 'm', system: '', messages: [{ role: 'user', content: 'x' }] }))
    expect(chunks.map(c => (c.type === 'delta' ? c.text : '')).join('')).toBe('Hello')
  })
})
