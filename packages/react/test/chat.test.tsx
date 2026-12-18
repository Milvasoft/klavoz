// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { KlavozChat, KlavozProvider, renderMarkdown, ShowMeButton } from '../src/index.js'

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

afterEach(() => {
  cleanup()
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
    render(
      <StrictMode>
        <KlavozProvider server="http://k.test" fetch={fake.fetch}>
          <KlavozChat variant="inline" welcome="Hi! Ask me anything." suggestions={['How do I add a contact?']} />
        </KlavozProvider>
      </StrictMode>
    )
    expect(screen.getByText('Hi! Ask me anything.')).toBeTruthy()
    const chat = document.querySelector('[data-klavoz-ui="chat"]')
    expect(chat).toBeTruthy()

    await act(async () => { fireEvent.click(screen.getByText('How do I add a contact?')) })

    await waitFor(() => expect(screen.getByText('here').tagName).toBe('STRONG'))
    await waitFor(() => expect(screen.getByText('Showing you: create a contact')).toBeTruthy())
    await waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next')).toBe(true))

    const chatCall = fake.calls.find(c => c.path === '/v1/chat')!
    expect(chatCall.body.messages).toEqual([{ role: 'user', content: 'How do I add a contact?' }])
    expect(chatCall.body.allowTours).toBe(true)
    expect(fake.calls.find(c => c.path === '/v1/tour/next')!.body.goal).toBe('create a contact')
    // The history is kept for the session.
    expect(sessionStorage.getItem('klavoz.chat')).toContain('create a contact')
  })

  it('floating: opens, sends settings, folds away on show_me; Show me button starts a tour from the input', async () => {
    const fake = fakeFetch([{ type: 'tool', name: 'show_me', input: { goal: 'add a deal' } }, { type: 'done' }])
    localStorage.setItem('klavoz.chat.settings', JSON.stringify({ model: 'mock/a', temperature: 0.2 }))
    render(
      <KlavozProvider server="http://k.test" fetch={fake.fetch}>
        <KlavozChat />
      </KlavozProvider>
    )
    fireEvent.click(screen.getByLabelText('Open guide'))
    const input = screen.getByPlaceholderText('Ask how to do something...')
    fireEvent.change(input, { target: { value: 'how do I add a deal' } })
    await act(async () => { fireEvent.click(screen.getByLabelText('Send')) })
    await waitFor(() => expect(screen.getByLabelText('Open guide')).toBeTruthy())
    expect(fake.calls.find(c => c.path === '/v1/chat')!.body.settings).toEqual({ model: 'mock/a', temperature: 0.2 })

    // Settings panel lists the server's models with price.
    fireEvent.click(screen.getByLabelText('Open guide'))
    fireEvent.click(screen.getByLabelText('Settings'))
    await waitFor(() => expect(screen.getByText('Model A · $1/$5 per 1M')).toBeTruthy())

    fireEvent.change(screen.getByPlaceholderText('Ask how to do something...'), { target: { value: 'export contacts' } })
    await act(async () => { fireEvent.click(screen.getByLabelText('Show me')) })
    await waitFor(() => expect(fake.calls.filter(c => c.path === '/v1/tour/next').some(c => c.body.goal === 'export contacts')).toBe(true))
  })

  it('ShowMeButton starts a tour with its goal', async () => {
    const fake = fakeFetch([])
    render(
      <KlavozProvider server="http://k.test" fetch={fake.fetch}>
        <ShowMeButton goal="invite a teammate" />
      </KlavozProvider>
    )
    await act(async () => { fireEvent.click(screen.getByText('Show me')) })
    await vi.waitFor(() => expect(fake.calls.some(c => c.path === '/v1/tour/next' && c.body.goal === 'invite a teammate')).toBe(true))
  })
})

describe('renderMarkdown', () => {
  it('escapes HTML and renders the light subset', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)> **b** `c` [l](https://x.io) [bad](javascript:alert(1))\n- one\n- two\n```js\n<b>x</b>\n```')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('<strong>b</strong>')
    expect(html).toContain('<code>c</code>')
    expect(html).toContain('<a href="https://x.io" target="_blank" rel="noopener noreferrer">l</a>')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
    expect(html).toContain('<pre data-lang="js"><code>&lt;b&gt;x&lt;/b&gt;</code></pre>')
  })
})
