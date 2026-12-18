// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createKlavoz, readEventStream } from '../src/index.js'
import { fakeFetch, jsonResponse, metrics, sse, streamResponse } from './helpers.js'

const stream = (chunks: string[]) => streamResponse(chunks).body as ReadableStream<Uint8Array>

describe('readEventStream', () => {
  it('reads events split across chunks, CRLF, comments and multi-line data', async () => {
    const got: string[] = []
    await readEventStream(stream([': hello\n', 'data: {"a"', ':1}\n\n', 'event: x\r\ndata: line1\r\ndata: line2\r\n\r\n', 'data: last']), d => got.push(d))
    expect(got).toEqual(['{"a":1}', 'line1\nline2', 'last'])
  })
})

describe('chat client', () => {
  it('posts /v1/chat with the key and page, streams deltas, the tool and done, and starts a tour', async () => {
    const fake = fakeFetch({
      '/v1/chat': () => streamResponse(sse([
        { type: 'delta', text: 'Sure, ' },
        { type: 'delta', text: 'let me show you.' },
        { type: 'tool', name: 'show_me', input: { goal: 'create a contact' } },
        { type: 'done', metrics: { modelMs: 5 } }
      ])),
      '/v1/tour/next': () => ({ target: null, text: 'Look here', waitFor: 'none', done: false, metrics })
    })
    const k = createKlavoz({ server: 'http://k.test/', key: 'pk_1', fetch: fake.fetch, userData: { tags: ['vip'] } })
    let text = ''
    const tools: string[] = []
    let doneMetrics: unknown
    const call = k.chat.send({ messages: [{ role: 'user', content: 'how do I add a contact?' }] }, {
      onDelta: t => { text += t },
      onTool: i => tools.push(i.goal),
      onDone: m => { doneMetrics = m }
    })
    await call.done
    expect(text).toBe('Sure, let me show you.')
    expect(tools).toEqual(['create a contact'])
    expect(doneMetrics).toEqual({ modelMs: 5 })
    const chat = fake.of('/v1/chat')[0]
    expect(chat.url).toBe('http://k.test/v1/chat')
    expect(chat.method).toBe('POST')
    expect(chat.headers.Authorization).toBe('Bearer pk_1')
    expect(chat.body.page.route).toBe('/')
    expect(chat.body.userData).toEqual({ tags: ['vip'] })
    await new Promise(r => setTimeout(r, 20))
    expect(fake.of('/v1/tour/next')[0]?.body.goal).toBe('create a contact')
    expect(k.tourActive).toBe(true)
    k.destroy()
  })

  it('does not start a tour when autoTourFromChat is false, and reports server errors', async () => {
    const fake = fakeFetch({
      '/v1/chat': () => streamResponse(sse([{ type: 'tool', name: 'show_me', input: { goal: 'x' } }, { type: 'done' }]))
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, autoTourFromChat: false })
    await k.chat.send({ messages: [] }, {}).done
    expect(fake.of('/v1/tour/next')).toHaveLength(0)

    const failing = createKlavoz({ server: 'http://k.test', fetch: (async () => jsonResponse({ error: 'Invalid key' }, 401)) as typeof fetch })
    let error = ''
    await failing.chat.send({ messages: [] }, { onError: m => { error = m } }).done
    expect(error).toBe('Invalid key')
    k.destroy()
    failing.destroy()
  })

  it('caches the config', async () => {
    const fake = fakeFetch({ '/v1/config': () => ({ models: [], defaultModel: 'm', tourModel: 'm', features: { chat: true, tour: true } }) })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.getConfig()
    await k.getConfig()
    expect(fake.of('/v1/config')).toHaveLength(1)
  })

  it('says so when something else answers at the server address', async () => {
    const page = (async () => new Response('<!DOCTYPE html><title>App</title>', { headers: { 'Content-Type': 'text/html' } })) as typeof fetch
    const k = createKlavoz({ server: 'http://k.test', fetch: page })
    let message = ''
    await k.chat.send({ messages: [{ role: 'user', content: 'hi' }] }, { onError: m => { message = m } }).done
    expect(message).toMatch(/no Klavoz server.*web page/)
    await expect(k.getConfig()).rejects.toThrow(/no Klavoz server/)
  })
})
