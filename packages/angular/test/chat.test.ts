import { afterEach, describe, expect, it, vi } from 'vitest'
import { Component, provideZonelessChangeDetection, type Type } from '@angular/core'
import { TestBed, type ComponentFixture } from '@angular/core/testing'
import { createKlavoz } from 'klavoz'
import { injectShowMeTool, KlavozChatComponent, provideKlavoz, ShowMeButtonComponent, type ChatItem, type KlavozSetup } from '../src/index.js'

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

function setup(fake: ReturnType<typeof fakeFetch>, klavoz: KlavozSetup = { server: 'http://k.test', fetch: fake.fetch }) {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideKlavoz(klavoz)] })
}

async function create<T>(type: Type<T>, inputs: Record<string, unknown> = {}): Promise<ComponentFixture<T>> {
  const fixture = TestBed.createComponent(type)
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value)
  fixture.autoDetectChanges()
  await fixture.whenStable()
  return fixture
}

/** Renders after a change and finds again, until the expectation holds. */
async function until(fixture: ComponentFixture<unknown>, check: () => void) {
  await vi.waitFor(async () => { await fixture.whenStable(); check() })
}

const $ = (fixture: ComponentFixture<unknown>, selector: string) => (fixture.nativeElement as HTMLElement).querySelector(selector) as HTMLElement
function type(el: HTMLElement, value: string) {
  (el as HTMLTextAreaElement).value = value
  el.dispatchEvent(new Event('input'))
}

afterEach(() => {
  TestBed.resetTestingModule()
  sessionStorage.clear()
  localStorage.clear()
  document.querySelectorAll('[data-klavoz-ui]').forEach(el => el.remove())
})

describe('KlavozChatComponent', () => {
  it('streams a delta and starts a tour on a show_me event', async () => {
    const fake = fakeFetch([
      { type: 'delta', text: 'Sure, **here** is how.' },
      { type: 'tool', name: 'show_me', input: { goal: 'create a contact' } },
      { type: 'done' }
    ])
    setup(fake)
    const fixture = await create(KlavozChatComponent, { variant: 'inline', welcome: 'Hi! Ask me anything.', suggestions: ['How do I add a contact?'] })
    const messages: ChatItem[] = []
    fixture.componentInstance.message.subscribe(m => messages.push(m))
    const root = fixture.nativeElement as HTMLElement
    expect(root.textContent).toContain('Hi! Ask me anything.')
    expect(root.querySelector('[data-klavoz-ui="chat"]')).toBeTruthy()
    expect(document.getElementById('klz-styles')).toBeTruthy()

    $(fixture, '.klz-suggestion').click()

    await until(fixture, () => expect($(fixture, '.klz-msg-assistant strong')?.textContent).toBe('here'))
    await until(fixture, () => expect(root.textContent).toContain('Showing you: create a contact'))
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next')).toBe(true))

    const chatCall = fake.calls.find(c => c.path === '/v1/chat')!
    expect(chatCall.body.messages).toEqual([{ role: 'user', content: 'How do I add a contact?' }])
    expect(chatCall.body.allowTours).toBe(true)
    expect(fake.calls.find(c => c.path === '/v1/tour/next')!.body.goal).toBe('create a contact')
    // The history is kept for the session.
    await until(fixture, () => expect(sessionStorage.getItem('klavoz.chat')).toContain('create a contact'))
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant'])
  })

  it('floating: opens, sends settings, folds away on show_me; Show me starts a tour from the input', async () => {
    const fake = fakeFetch([{ type: 'tool', name: 'show_me', input: { goal: 'add a deal' } }, { type: 'done' }])
    localStorage.setItem('klavoz.chat.settings', JSON.stringify({ model: 'mock/a', temperature: 0.2 }))
    setup(fake)
    const fixture = await create(KlavozChatComponent)
    $(fixture, '[aria-label="Open guide"]').click()
    await fixture.whenStable()
    type($(fixture, 'textarea'), 'how do I add a deal')
    await fixture.whenStable()
    $(fixture, '[aria-label="Send"]').click()
    await until(fixture, () => expect($(fixture, '[aria-label="Open guide"]')).toBeTruthy())
    expect(fake.calls.find(c => c.path === '/v1/chat')!.body.settings).toEqual({ model: 'mock/a', temperature: 0.2 })

    // Settings panel lists the server's models with price.
    $(fixture, '[aria-label="Open guide"]').click()
    await fixture.whenStable()
    $(fixture, '[aria-label="Settings"]').click()
    await until(fixture, () => expect((fixture.nativeElement as HTMLElement).textContent).toContain('Model A · $1/$5 per 1M'))

    type($(fixture, 'textarea'), 'export contacts')
    await fixture.whenStable()
    $(fixture, '[aria-label="Show me"]').click()
    await vi.waitFor(() => expect(fake.calls.filter(c => c.path === '/v1/tour/next').some(c => c.body.goal === 'export contacts')).toBe(true))
  })
})

describe('ShowMeButtonComponent', () => {
  it('starts a tour with its goal', async () => {
    const fake = fakeFetch([])
    setup(fake)
    const fixture = await create(ShowMeButtonComponent, { goal: 'invite a teammate' })
    const button = $(fixture, 'button')
    expect(button.textContent?.trim()).toBe('Show me')
    expect(button.className).toBe('klz-root klz-show-me')
    button.click()
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'invite a teammate')).toBe(true))
  })

  it('projects content and passes act to startTour', async () => {
    const fake = fakeFetch([])
    const klavoz = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    const start = vi.spyOn(klavoz, 'startTour').mockResolvedValue()
    setup(fake, { instance: klavoz })
    @Component({ imports: [ShowMeButtonComponent], template: '<klavoz-show-me goal="export contacts" act className="mine">Do it</klavoz-show-me>' })
    class Host {}
    const fixture = await create(Host)
    const button = $(fixture, 'button')
    expect(button.textContent?.trim()).toBe('Do it')
    expect(button.className).toBe('mine')
    button.click()
    expect(start).toHaveBeenCalledWith({ goal: 'export contacts', act: true })
    klavoz.destroy()
  })
})

describe('injectShowMeTool', () => {
  it('hands tool calls to the instance', async () => {
    const fake = fakeFetch([])
    setup(fake)
    const { tool, handle } = TestBed.runInInjectionContext(() => injectShowMeTool())
    expect(tool.openai.function.name).toBe('show_me')
    void handle({ goal: 'open settings' })
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'open settings')).toBe(true))
  })
})
