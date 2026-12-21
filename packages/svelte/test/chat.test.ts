// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRawSnippet, flushSync, mount, unmount } from 'svelte'
import { createKlavoz } from 'klavoz'
import { createKlavozContext, klavozContextKey, KlavozChat, KlavozProvider, ShowMeButton, type ChatItem } from '../src/index.js'

interface Call { path: string; body: any }

function fakeFetch(chatEvents: unknown[]) {
  const calls: Call[] = []
  const json = (v: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => v, text: async () => JSON.stringify(v) }) as unknown as Response
  const fn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input)).pathname
    calls.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
    if (path === '/v1/config') {
      return json({ models: [{ id: 'mock/a', label: 'Model A', provider: 'mock', price: { input: 1, output: 5 } }], defaultModel: 'mock/a', tourModel: 'mock/a', features: { chat: true, tour: true } })
    }
    if (path === '/v1/chat') {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(c) { for (const e of chatEvents) c.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)); c.close() }
      })
      return { ok: true, status: 200, headers: new Headers(), body, text: async () => '' } as unknown as Response
    }
    if (path === '/v1/tour/next') return json({ target: null, text: 'Open Contacts first.', waitFor: 'none', done: false, metrics: { modelMs: 1, inputTokens: 1, outputTokens: 1, cost: null, model: 'mock/a', inventedTarget: false } })
    return json({ ok: true })
  }) as typeof fetch
  return { fetch: fn, calls }
}

const cleanups: (() => void)[] = []
function mountWith(component: any, fake: ReturnType<typeof fakeFetch>, props: Record<string, unknown> = {}) {
  const context = createKlavozContext({ server: 'http://k.test', fetch: fake.fetch })
  const target = document.body.appendChild(document.createElement('div'))
  const app = mount(component, { target, props, context: new Map([[klavozContextKey, context]]) })
  cleanups.push(() => { unmount(app); context.destroy(); target.remove() })
  flushSync()
  return target
}

const click = (el: Element | null) => { (el as HTMLElement).click(); flushSync() }
function type(el: Element | null, value: string) {
  const input = el as HTMLTextAreaElement
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
}

afterEach(() => {
  cleanups.splice(0).forEach(fn => fn())
  sessionStorage.clear()
  localStorage.clear()
  document.querySelectorAll('[data-klavoz-ui]').forEach(el => el.remove())
})

describe('KlavozChat', () => {
  it('streams a delta and starts a tour on a show_me event', async () => {
    const fake = fakeFetch([
      { type: 'delta', text: 'Sure, **here** is how.' },
      { type: 'tool', name: 'show_me', input: { goal: 'create a contact' } },
      { type: 'done' }
    ])
    const messages: ChatItem[] = []
    const root = mountWith(KlavozChat, fake, { variant: 'inline', welcome: 'Hi! Ask me anything.', suggestions: ['How do I add a contact?'], onmessage: (m: ChatItem) => messages.push(m) })
    expect(root.textContent).toContain('Hi! Ask me anything.')
    expect(root.querySelector('[data-klavoz-ui="chat"]')).toBeTruthy()
    expect(document.getElementById('klz-styles')).toBeTruthy()

    click(root.querySelector('.klz-suggestion'))

    await vi.waitFor(() => expect(root.querySelector('.klz-msg-assistant strong')?.textContent).toBe('here'))
    await vi.waitFor(() => expect(root.textContent).toContain('Showing you: create a contact'))
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next')).toBe(true))

    const chatCall = fake.calls.find(c => c.path === '/v1/chat')!
    expect(chatCall.body.messages).toEqual([{ role: 'user', content: 'How do I add a contact?' }])
    expect(chatCall.body.allowTours).toBe(true)
    expect(fake.calls.find(c => c.path === '/v1/tour/next')!.body.goal).toBe('create a contact')
    // The history is kept for the session.
    expect(sessionStorage.getItem('klavoz.chat')).toContain('create a contact')
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant'])
  })

  it('floating: opens, sends settings, folds away on show_me; Show me starts a tour from the input', async () => {
    const fake = fakeFetch([{ type: 'tool', name: 'show_me', input: { goal: 'add a deal' } }, { type: 'done' }])
    localStorage.setItem('klavoz.chat.settings', JSON.stringify({ model: 'mock/a', temperature: 0.2 }))
    const root = mountWith(KlavozChat, fake)
    click(root.querySelector('[aria-label="Open guide"]'))
    type(root.querySelector('textarea'), 'how do I add a deal')
    click(root.querySelector('[aria-label="Send"]'))
    await vi.waitFor(() => { flushSync(); expect(root.querySelector('[aria-label="Open guide"]')).toBeTruthy() })
    expect(fake.calls.find(c => c.path === '/v1/chat')!.body.settings).toEqual({ model: 'mock/a', temperature: 0.2 })

    // Settings panel lists the server's models with price.
    click(root.querySelector('[aria-label="Open guide"]'))
    click(root.querySelector('[aria-label="Settings"]'))
    await vi.waitFor(() => { flushSync(); expect(root.textContent).toContain('Model A · $1/$5 per 1M') })

    type(root.querySelector('textarea'), 'export contacts')
    click(root.querySelector('[aria-label="Show me"]'))
    await vi.waitFor(() => expect(fake.calls.filter(c => c.path === '/v1/tour/next').some(c => c.body.goal === 'export contacts')).toBe(true))
  })
})

describe('ShowMeButton', () => {
  it('starts a tour with its goal', async () => {
    const fake = fakeFetch([])
    const root = mountWith(ShowMeButton, fake, { goal: 'invite a teammate' })
    const button = root.querySelector('button')!
    expect(button.textContent).toBe('Show me')
    expect(button.className).toBe('klz-root klz-show-me')
    click(button)
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'invite a teammate')).toBe(true))
  })

  it('passes act to startTour', () => {
    const fake = fakeFetch([])
    const klavoz = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    const start = vi.spyOn(klavoz, 'startTour').mockResolvedValue()
    const context = createKlavozContext({ instance: klavoz })
    const target = document.body.appendChild(document.createElement('div'))
    const app = mount(ShowMeButton, { target, props: { goal: 'export contacts', act: true }, context: new Map([[klavozContextKey, context]]) })
    flushSync()
    click(target.querySelector('button'))
    expect(start).toHaveBeenCalledWith({ goal: 'export contacts', act: true })
    unmount(app)
    target.remove()
    klavoz.destroy()
  })
})

describe('KlavozProvider', () => {
  it('renders its children',  () => {
    const fake = fakeFetch([])
    const target = document.body.appendChild(document.createElement('div'))
    const children = createRawSnippet(() => ({ render: () => '<p>app</p>' }))
    const app = mount(KlavozProvider, { target, props: { server: 'http://k.test', fetch: fake.fetch, children } })
    flushSync()
    expect(target.textContent).toBe('app')
    unmount(app)
    target.remove()
  })
})
