import { describe, expect, it } from 'vitest'
import type { ServerConfig, TourStats, TourStep } from '@klavoz/protocol'
import { createKlavozServer } from '../src/index.js'
import type { KlavozProvider } from '../src/index.js'
import { get, knowledge, post, silent, tourRequest } from './helpers.js'

const server = () => createKlavozServer({ knowledge, providers: { mock: true }, logger: silent })

describe('mock tour through server.fetch', () => {
  it('serves the config', async () => {
    const res = await server().fetch(get('/v1/config'))
    expect(res.status).toBe(200)
    const config = await res.json() as ServerConfig
    expect(config.models.map(m => m.id)).toEqual(['mock/mock'])
    expect(config).toMatchObject({ defaultModel: 'mock/mock', tourModel: 'mock/mock', features: { chat: true, tour: true }, app: { name: 'Acme CRM' } })
  })

  it('runs a tour: pick, input, dialog, done, finish, stats', async () => {
    const s = server()

    const first = await s.fetch(post('/v1/tour/next', { ...tourRequest(), screenMs: 12 }))
    expect(first.status).toBe(200)
    const step1 = await first.json() as TourStep
    expect(step1).toMatchObject({ target: 'e2', waitFor: 'route', done: false })
    expect(step1.text).toContain('Contacts')
    expect(step1.metrics).toMatchObject({ model: 'mock/mock', cost: null, inventedTarget: false })
    expect(step1.metrics.inputTokens).toBeGreaterThan(0)

    // The same tour asks again: still counted as one start. The used Contacts link is skipped.
    const again = await s.fetch(post('/v1/tour/next', tourRequest({
      screen: {
        route: '/contacts', title: 'Contacts',
        elements: [{ id: 'e1', role: 'link', label: 'Contacts' }, { id: 'e2', role: 'button', label: 'New contact' }, { id: 'e3', role: 'button', label: 'Export' }]
      },
      steps: [{ target: 'e2', text: 'Click Contacts.', outcome: 'done' }]
    })))
    expect(await again.json()).toMatchObject({ target: 'e2', waitFor: 'click' })

    const unmet = await s.fetch(post('/v1/tour/next', tourRequest({
      screen: {
        route: '/contacts/new', title: 'New contact', unmet: ['Name is required'],
        elements: [{ id: 'e1', role: 'button', label: 'Save' }, { id: 'e2', role: 'input:text', label: 'Email (filled)' }, { id: 'e3', role: 'input:text', label: 'Name (empty)' }]
      }
    })))
    expect(await unmet.json()).toMatchObject({ target: 'e3', waitFor: 'input', text: 'Fill in Name.' })

    const dialog = await s.fetch(post('/v1/tour/next', tourRequest({
      screen: {
        state: 'BLOCKING dialog: Discard changes?',
        elements: [{ id: 'e1', role: 'button', label: 'Cancel' }, { id: 'e2', role: 'button', label: 'Keep editing' }]
      }
    })))
    expect(await dialog.json()).toMatchObject({ target: 'e2', waitFor: 'click' })

    const done = await s.fetch(post('/v1/tour/next', tourRequest({ screen: { state: 'contact-saved', route: '/contacts/7' } })))
    expect(await done.json()).toMatchObject({ target: null, done: true, waitFor: 'none' })

    const finish = await s.fetch(post('/v1/tour/finish', { tourId: 't1', mode: 'tagged', outcome: 'done', goalReached: true, steps: 5 }))
    expect(await finish.json()).toEqual({ ok: true })

    const stats = await (await s.fetch(get('/v1/tour/stats'))).json() as TourStats[]
    const tagged = stats.find(x => x.mode === 'tagged')!
    expect(tagged).toMatchObject({ started: 1, finished: 1, goalReached: 1, completionRate: 1, steps: 5, invalidTargets: 0, failures: 0 })
    expect(tagged.averageScreenMs).toBeCloseTo(12 / 5, 1)
    expect(stats.find(x => x.mode === 'untagged')).toMatchObject({ started: 0, steps: 0 })
    expect(s.stats()).toEqual(stats)
  })

  it('speaks Turkish for a Turkish goal', async () => {
    const res = await server().fetch(post('/v1/tour/next', tourRequest({
      goal: 'Nasıl kişi eklerim?',
      screen: { elements: [{ id: 'e1', role: 'link', label: 'Fırsatlar' }, { id: 'e2', role: 'link', label: 'Kişiler' }] }
    })))
    expect(await res.json()).toMatchObject({ target: 'e2', text: 'Kişiler öğesine tıkla.' })
  })

  it('validates the body', async () => {
    const s = server()
    const noGoal = await s.fetch(post('/v1/tour/next', { ...tourRequest(), goal: '  ' }))
    expect(noGoal.status).toBe(400)
    expect(await noGoal.json()).toEqual({ error: 'goal is required.' })
    expect((await s.fetch(post('/v1/tour/next', { goal: 'x' }))).status).toBe(400)
    const bad = new Request('http://test/v1/tour/next', { method: 'POST', body: '{nope' })
    expect((await s.fetch(bad)).status).toBe(400)
    const big = await s.fetch(post('/v1/tour/next', { ...tourRequest(), pad: 'x'.repeat(300 * 1024) }))
    expect(big.status).toBe(413)
    expect((await s.fetch(post('/v1/tour/next', { ...tourRequest(), model: 'anthropic/nope' }))).status).toBe(400)
    expect((await s.fetch(post('/v1/tour/finish', { tourId: 't', outcome: 'weird' }))).status).toBe(400)
    expect((await s.fetch(get('/v1/tour/next'))).status).toBe(405)
    expect((await s.fetch(get('/v1/nothing'))).status).toBe(404)
    expect(await (await s.fetch(get('/health'))).json()).toEqual({ ok: true })
  })

  it('mounts under a base path', async () => {
    const s = createKlavozServer({ providers: { mock: true }, logger: silent, basePath: '/klavoz/' })
    expect((await s.fetch(get('/klavoz/v1/config'))).status).toBe(200)
    expect((await s.fetch(get('/v1/config'))).status).toBe(404)
  })

  it('offers the Anthropic defaults with haiku for tours', () => {
    const s = createKlavozServer({ providers: { anthropic: { apiKey: 'k' } }, logger: silent })
    expect(s.config().models.map(m => m.id)).toEqual(['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5'])
    expect(s.config().tourModel).toBe('anthropic/claude-haiku-5-5')
    expect(s.config().defaultModel).toBe('anthropic/claude-haiku-5-5')
    const t = createKlavozServer({ providers: { anthropic: { apiKey: 'k' } }, defaultModel: 'anthropic/claude-sonnet-5-5', logger: silent })
    expect(t.config()).toMatchObject({ defaultModel: 'anthropic/claude-sonnet-5-5', tourModel: 'anthropic/claude-haiku-5-5' })
  })
})

describe('step retry', () => {
  function fake(answers: string[]): KlavozProvider & { calls: number } {
    const p = {
      name: 'fake',
      calls: 0,
      async complete() {
        const text = answers[Math.min(p.calls, answers.length - 1)]
        p.calls++
        return { text, inputTokens: 100, outputTokens: 10, model: 'fake-1' }
      },
      async *stream() { /* unused */ }
    }
    return p
  }
  const models = [{ id: 'fake/fake-1', label: 'Fake', provider: 'fake', price: { input: 1, output: 5 } }]

  it('asks once more after an unreadable answer and sums the tokens', async () => {
    const provider = fake(['Sure, here you go!', '{"target":"e2","text":"Open Contacts.","waitFor":"route","done":false}'])
    const s = createKlavozServer({ providers: { custom: { fake: provider } }, models, logger: silent })
    const res = await s.fetch(post('/v1/tour/next', tourRequest()))
    expect(res.status).toBe(200)
    const step = await res.json() as TourStep
    expect(provider.calls).toBe(2)
    expect(step).toMatchObject({ target: 'e2', text: 'Open Contacts.', waitFor: 'route' })
    expect(step.metrics).toMatchObject({ inputTokens: 200, outputTokens: 20, model: 'fake/fake-1' })
    expect(step.metrics.cost).toBeCloseTo((200 * 1 + 20 * 5) / 1e6, 10)
    expect(s.stats()[0]).toMatchObject({ steps: 1, failures: 0 })
  })

  it('answers 502 when the second answer is unreadable too', async () => {
    const provider = fake(['{"target":', '{"target": still broken'])
    const s = createKlavozServer({ providers: { custom: { fake: provider } }, models, logger: silent })
    const res = await s.fetch(post('/v1/tour/next', tourRequest()))
    expect(res.status).toBe(502)
    expect(await res.json()).toHaveProperty('error')
    expect(s.stats()[0]).toMatchObject({ steps: 1, failures: 1 })
  })

  it('shows an answer that is prose twice as an explanation', async () => {
    const provider = fake(['No button here adds one.', 'No button here adds one.'])
    const s = createKlavozServer({ providers: { custom: { fake: provider } }, models, logger: silent })
    const res = await s.fetch(post('/v1/tour/next', tourRequest()))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ target: null, text: 'No button here adds one.', waitFor: 'none', done: false })
    expect(provider.calls).toBe(2)
  })

  it('counts an invented target', async () => {
    const provider = fake(['{"target":"e99","text":"Click it.","waitFor":"click"}'])
    const s = createKlavozServer({ providers: { custom: { fake: provider } }, models, logger: silent })
    const step = await (await s.fetch(post('/v1/tour/next', tourRequest()))).json() as TourStep
    expect(step).toMatchObject({ target: null, waitFor: 'none', metrics: { inventedTarget: true } })
    expect(s.stats()[0].invalidTargets).toBe(1)
  })

  it('answers 502 when the provider fails', async () => {
    const provider: KlavozProvider = { name: 'fake', async complete() { throw new Error('down') }, async *stream() { /* unused */ } }
    const s = createKlavozServer({ providers: { custom: { fake: provider } }, models, logger: silent })
    expect((await s.fetch(post('/v1/tour/next', tourRequest()))).status).toBe(502)
    expect(s.stats()[0].failures).toBe(1)
  })
})
