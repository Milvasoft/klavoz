// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createKlavoz } from 'klavoz'
import { createKlavozPlugin, KlavozChat, provideKlavoz, ShowMeButton, useShowMeTool, type ChatItem } from '../src/index.js'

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

const mounted: VueWrapper[] = []
function mountWith<C>(component: C, fake: ReturnType<typeof fakeFetch>, options: Record<string, unknown> = {}) {
  const wrapper = mount(component as any, { attachTo: document.body, global: { plugins: [createKlavozPlugin({ server: 'http://k.test', fetch: fake.fetch })] }, ...options })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  mounted.splice(0).forEach(w => w.unmount())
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
    const wrapper = mountWith(KlavozChat, fake, { props: { variant: 'inline', welcome: 'Hi! Ask me anything.', suggestions: ['How do I add a contact?'] } })
    expect(wrapper.text()).toContain('Hi! Ask me anything.')
    expect(document.querySelector('[data-klavoz-ui="chat"]')).toBeTruthy()
    expect(document.getElementById('klz-styles')).toBeTruthy()

    await wrapper.find('.klz-suggestion').trigger('click')

    await vi.waitFor(() => expect(wrapper.find('.klz-msg-assistant strong').text()).toBe('here'))
    await vi.waitFor(() => expect(wrapper.text()).toContain('Showing you: create a contact'))
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next')).toBe(true))

    const chatCall = fake.calls.find(c => c.path === '/v1/chat')!
    expect(chatCall.body.messages).toEqual([{ role: 'user', content: 'How do I add a contact?' }])
    expect(chatCall.body.allowTours).toBe(true)
    expect(fake.calls.find(c => c.path === '/v1/tour/next')!.body.goal).toBe('create a contact')
    // The history is kept for the session.
    expect(sessionStorage.getItem('klavoz.chat')).toContain('create a contact')
    const messages = wrapper.emitted('message') as ChatItem[][]
    expect(messages.map(m => m[0].role)).toEqual(['user', 'assistant'])
  })

  it('floating: opens, sends settings, folds away on show_me; Show me starts a tour from the input', async () => {
    const fake = fakeFetch([{ type: 'tool', name: 'show_me', input: { goal: 'add a deal' } }, { type: 'done' }])
    localStorage.setItem('klavoz.chat.settings', JSON.stringify({ model: 'mock/a', temperature: 0.2 }))
    const wrapper = mountWith(KlavozChat, fake)
    await wrapper.find('[aria-label="Open guide"]').trigger('click')
    await wrapper.find('textarea').setValue('how do I add a deal')
    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Open guide"]').exists()).toBe(true))
    expect(fake.calls.find(c => c.path === '/v1/chat')!.body.settings).toEqual({ model: 'mock/a', temperature: 0.2 })

    // Settings panel lists the server's models with price.
    await wrapper.find('[aria-label="Open guide"]').trigger('click')
    await wrapper.find('[aria-label="Settings"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Model A · $1/$5 per 1M')

    await wrapper.find('textarea').setValue('export contacts')
    await wrapper.find('[aria-label="Show me"]').trigger('click')
    await vi.waitFor(() => expect(fake.calls.filter(c => c.path === '/v1/tour/next').some(c => c.body.goal === 'export contacts')).toBe(true))
  })
})

describe('ShowMeButton', () => {
  it('starts a tour with its goal', async () => {
    const fake = fakeFetch([])
    const wrapper = mountWith(ShowMeButton, fake, { props: { goal: 'invite a teammate' } })
    expect(wrapper.text()).toBe('Show me')
    expect(wrapper.classes()).toContain('klz-show-me')
    await wrapper.trigger('click')
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'invite a teammate')).toBe(true))
  })

  it('takes slot content and a class', () => {
    const fake = fakeFetch([])
    const wrapper = mountWith(ShowMeButton, fake, { props: { goal: 'x' }, attrs: { class: 'mine' }, slots: { default: () => 'Guide me' } })
    expect(wrapper.text()).toBe('Guide me')
    expect(wrapper.classes()).toEqual(['mine'])
  })
  it('passes act to startTour', async () => {
    const fake = fakeFetch([])
    const klavoz = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    const start = vi.spyOn(klavoz, 'startTour').mockResolvedValue()
    const wrapper = mount(ShowMeButton, { props: { goal: 'export contacts', act: true }, global: { plugins: [createKlavozPlugin({ instance: klavoz })] } })
    mounted.push(wrapper)
    await wrapper.trigger('click')
    expect(start).toHaveBeenCalledWith({ goal: 'export contacts', act: true })
    klavoz.destroy()
  })
})

describe('provideKlavoz and useShowMeTool', () => {
  it('provides an instance to children and hands tool calls to it', async () => {
    const fake = fakeFetch([])
    let handle: ((input: { goal: string }) => Promise<void>) | undefined
    let tool: unknown
    const Child = defineComponent({ setup() { ({ handle, tool } = useShowMeTool()); return () => null } })
    const Root = defineComponent({ setup() { provideKlavoz({ server: 'http://k.test', fetch: fake.fetch }); return () => h(Child) } })
    const wrapper = mount(Root)
    mounted.push(wrapper)
    expect((tool as { openai: unknown }).openai).toBeTruthy()
    void handle!({ goal: 'open settings' })
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'open settings')).toBe(true))
  })
})
