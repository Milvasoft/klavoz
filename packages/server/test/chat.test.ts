import { describe, expect, it } from 'vitest'
import { createKlavozServer } from '../src/index.js'
import type { KlavozProvider, StreamRequest } from '../src/index.js'
import { knowledge, post, readEvents, silent } from './helpers.js'

describe('chat through server.fetch', () => {
  const s = createKlavozServer({ knowledge, providers: { mock: true }, logger: silent })

  it('streams deltas then show_me for a how-to question', async () => {
    const res = await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'How do I add a contact?' }] }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/)
    const events = await readEvents(res)
    const deltas = events.filter(e => e.type === 'delta')
    expect(deltas.length).toBeGreaterThan(1)
    expect(deltas.map(e => e.type === 'delta' ? e.text : '').join('')).toBe('Let me show you on your screen.')
    const toolAt = events.findIndex(e => e.type === 'tool')
    expect(toolAt).toBeGreaterThan(events.findIndex(e => e.type === 'delta'))
    expect(events[toolAt]).toEqual({ type: 'tool', name: 'show_me', input: { goal: 'How do I add a contact?' } })
    const done = events[events.length - 1]
    expect(done.type).toBe('done')
    if (done.type === 'done') expect(done.metrics).toMatchObject({ model: 'mock/mock', cost: null })
  })

  it('answers without a tool when tours are off or it is not a how-to question', async () => {
    const off = await readEvents(await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'How do I add a contact?' }], allowTours: false })))
    expect(off.some(e => e.type === 'tool')).toBe(false)
    const chat = await readEvents(await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'Hello there' }] })))
    expect(chat.some(e => e.type === 'tool')).toBe(false)
    expect(chat.filter(e => e.type === 'delta').map(e => e.type === 'delta' ? e.text : '').join('')).toContain('Hello there')
    expect(chat[chat.length - 1].type).toBe('done')
  })

  it('validates messages and the model', async () => {
    expect((await s.fetch(post('/v1/chat', { messages: [] }))).status).toBe(400)
    expect((await s.fetch(post('/v1/chat', {}))).status).toBe(400)
    expect((await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'hi' }], settings: { model: 'x/y' } }))).status).toBe(400)
  })

  it('marks a question that a tour answered, so the next one is not taken for the old one', async () => {
    let seen: StreamRequest | null = null
    const provider: KlavozProvider = {
      name: 'fake',
      async complete() { throw new Error('unused') },
      async *stream(request) { seen = request; yield { type: 'delta', text: 'ok' } }
    }
    const f = createKlavozServer({ knowledge, providers: { custom: { fake: provider } }, models: [{ id: 'fake/m', label: 'M', provider: 'fake' }], logger: silent })
    await readEvents(await f.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'Add a contact?' }, { role: 'user', content: 'Export my data?' }] })))
    expect((seen as unknown as StreamRequest).messages.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('starts the tour with the user\'s own words, not with the model\'s shorter version', async () => {
    const provider: KlavozProvider = {
      name: 'fake',
      async complete() { throw new Error('unused') },
      async *stream() { yield { type: 'tool', name: 'show_me', input: { goal: 'add a user' } } }
    }
    const f = createKlavozServer({ knowledge, providers: { custom: { fake: provider } }, models: [{ id: 'fake/m', label: 'M', provider: 'fake' }], logger: silent })
    const goal = async (...said: string[]) => {
      const events = await readEvents(await f.fetch(post('/v1/chat', { messages: said.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content })) })))
      const tool = events.find(e => e.type === 'tool')
      return tool?.type === 'tool' ? tool.input.goal : null
    }
    expect(await goal('How do I add an app user?')).toBe('How do I add an app user?')
    // Later in a talk the words may lean on what was said before.
    expect(await goal('What is an app user?', 'Someone who signed up.', 'Show me how to add one')).toBe('Show me how to add one (add a user)')
  })

  it('caps the history, clamps settings, builds the system prompt and stops after show_me', async () => {
    let seen: StreamRequest | null = null
    const provider: KlavozProvider = {
      name: 'fake',
      async complete() { throw new Error('unused') },
      async *stream(request) {
        seen = request
        yield { type: 'delta', text: 'Sure.' }
        yield { type: 'tool', name: 'show_me', input: {} }
        yield { type: 'delta', text: 'ignored after the tool' }
        yield { type: 'usage', inputTokens: 1000, outputTokens: 100 }
      }
    }
    const f = createKlavozServer({
      knowledge,
      providers: { custom: { fake: provider } },
      models: [{ id: 'fake/m', label: 'M', provider: 'fake', price: { input: 2, output: 10 } }],
      userData: async () => ({ connections: ['order-api'] }),
      logger: silent
    })
    const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i} ${i >= 35 ? 'x'.repeat(9000) : ''}` }))
    messages.push({ role: 'user', content: 'show me deals' })
    const events = await readEvents(await f.fetch(post('/v1/chat', {
      messages, settings: { temperature: 7, maxTokens: 99999 }, page: { route: '/deals', title: 'Deals' }, userData: { deals: ['Big one'] }
    })))
    const req = seen as unknown as StreamRequest
    expect(req.messages.length).toBeLessThanOrEqual(30)
    expect(req.messages[0].role).toBe('user')
    expect(Math.max(...req.messages.map(m => m.content.length))).toBeLessThanOrEqual(8192)
    expect(req.temperature).toBe(1)
    expect(req.maxTokens).toBe(4096)
    expect(req.tools?.[0].name).toBe('show_me')
    expect(req.system).toContain('Acme CRM')
    expect(req.system).toContain('route="/deals"')
    expect(req.system).toContain('connections: order-api')
    expect(req.system).toContain('deals: Big one')
    expect(events.map(e => e.type)).toEqual(['delta', 'tool', 'done'])
    expect(events[1]).toEqual({ type: 'tool', name: 'show_me', input: { goal: 'show me deals' } })
    const done = events[2]
    if (done.type === 'done') expect(done.metrics?.cost).toBeCloseTo((1000 * 2 + 100 * 10) / 1e6, 10)
  })

  it('sends an error event when the provider fails mid-stream', async () => {
    const provider: KlavozProvider = {
      name: 'fake',
      async complete() { throw new Error('unused') },
      async *stream() { yield { type: 'delta', text: 'Hi' }; throw new Error('boom') }
    }
    const f = createKlavozServer({ providers: { custom: { fake: provider } }, models: [{ id: 'fake/m', label: 'M', provider: 'fake' }], logger: silent })
    const events = await readEvents(await f.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'hi' }] })))
    expect(events.map(e => e.type)).toEqual(['delta', 'error'])
  })
})
