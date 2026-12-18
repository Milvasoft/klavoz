// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKlavoz, type KlavozEvents } from '../src/index.js'
import { fakeFetch, metrics } from './helpers.js'

const bubble = () => document.querySelector('[data-klavoz-ui="tour"]')?.shadowRoot?.querySelector('.bubble') as HTMLElement | null

afterEach(() => { document.body.innerHTML = '' })

describe('tour loop', () => {
  it('start → step shown → click target → history has outcome done → done → finish', async () => {
    document.body.innerHTML = `
      <main><button data-tour="new-contact">New contact</button><button data-tour="other">Other</button></main>`
    const answers = [
      { target: 'e1', text: 'Click New contact.', waitFor: 'click', done: false, metrics },
      { target: null, text: 'All set.', waitFor: 'none', done: true, metrics }
    ]
    const fake = fakeFetch({
      '/v1/tour/next': () => answers.shift(),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en', userData: { lists: ['VIP'] }, debug: true })
    const events: string[] = []
    let end: KlavozEvents['tour:end'] | null = null
    k.on('tour:start', () => events.push('start'))
    k.on('tour:step', e => events.push(`step ${e.number} ${e.mode}`))
    k.on('tour:end', e => { end = e })

    await k.startTour({ goal: 'Create a contact', model: 'mock/fast' })
    expect(k.tourActive).toBe(true)
    const first = fake.of('/v1/tour/next')[0].body
    expect(first).toMatchObject({ goal: 'Create a contact', mode: 'tagged', steps: [], model: 'mock/fast', locale: 'en', userData: { lists: ['VIP'] } })
    expect(first.screen.elements.map((e: { tour: string }) => e.tour)).toEqual(['new-contact', 'other'])
    expect(bubble()?.textContent).toContain('Click New contact.')
    expect(bubble()?.textContent).toContain('Skip')
    expect(bubble()?.querySelector('.metrics')?.textContent).toContain('el.')

    // A click inside the tour's own bubble is not a move on the page.
    ;(bubble()?.querySelector('.title') as HTMLElement).click()
    expect(fake.of('/v1/tour/next')).toHaveLength(1)

    ;(document.querySelector('[data-tour="new-contact"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')).toHaveLength(2), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[1].body.steps).toEqual([{ target: 'New contact', text: 'Click New contact.', outcome: 'done' }])

    await vi.waitFor(() => expect(bubble()?.textContent).toContain('All set.'))
    const finish = [...(bubble()?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Finish') as HTMLButtonElement
    expect(finish).toBeTruthy()
    finish.click()

    expect(k.tourActive).toBe(false)
    expect(bubble()).toBeFalsy()
    const done = fake.of('/v1/tour/finish')[0].body
    expect(done).toMatchObject({ outcome: 'done', goalReached: false, steps: 2, mode: 'tagged' })
    expect(end).toMatchObject({ outcome: 'done', steps: 2 })
    expect(events).toEqual(['start', 'step 1 tagged', 'step 2 tagged'])
    k.destroy()
  })

  it('explaining an unchanged screen over and over ends the tour instead of going on', async () => {
    document.body.innerHTML = '<main><button>Export</button></main>'
    const fake = fakeFetch({
      '/v1/tour/next': () => ({ target: null, text: `No way here ${fake.of('/v1/tour/next').length}.`, waitFor: 'none', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en' })
    const press = (name: string) => ([...(bubble()?.querySelectorAll('button') ?? [])].find(b => b.textContent === name) as HTMLButtonElement).click()
    await k.startTour({ goal: 'Add a user' })
    for (const n of [2, 3]) {
      press('Next')
      await vi.waitFor(() => expect(bubble()?.textContent).toContain(`No way here ${n}.`), { timeout: 3000 })
    }
    press('Finish')
    expect(k.tourActive).toBe(false)
    expect(fake.of('/v1/tour/next')).toHaveLength(3)
    k.destroy()
  })

  it('report goes on with the tour, replaces a step written without it, and counts once the model says done', async () => {
    document.body.innerHTML = '<main><button data-tour="save">Save</button><button data-tour="add-trigger">Add trigger</button></main>'
    let slow: ((v: unknown) => void) | null = null
    const fake = fakeFetch({
      '/v1/tour/next': (body) => {
        const n = fake.of('/v1/tour/next').length
        if (n === 1) return { target: 'e1', text: 'Save it.', waitFor: 'click', done: false, metrics }
        if (n === 2) return new Promise(resolve => { slow = resolve })
        if (n === 3) return { target: 'e2', text: 'Now add the trigger.', waitFor: 'click', done: false, metrics }
        return { target: null, text: `Done: ${body.screen.state}`, waitFor: 'none', done: true, metrics }
      },
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.startTour({ goal: 'Create a workflow with a webhook' })
    ;(document.querySelector('[data-tour="save"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(slow).toBeTruthy(), { timeout: 3000 })

    k.report('workflow saved')
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Now add the trigger.'), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[2].body.screen.state).toContain('done during this tour: workflow saved')
    // The late answer to the replaced call changes nothing.
    slow!({ target: 'e1', text: 'Save again.', waitFor: 'click', done: false, metrics })
    await new Promise(r => setTimeout(r, 20))
    expect(bubble()?.textContent).toContain('Now add the trigger.')

    k.report('trigger added')
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Done:'), { timeout: 3000 })
    ;([...(bubble()?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Finish') as HTMLButtonElement).click()
    expect(fake.of('/v1/tour/finish')[0].body).toMatchObject({ outcome: 'done', goalReached: true })
    k.destroy()
  })

  it('a click elsewhere is offtrack; Escape closes; requirements reach the screen', async () => {
    document.body.innerHTML = '<main><button data-tour="a">A</button><button id="b">B</button></main>'
    const fake = fakeFetch({
      '/v1/tour/next': () => ({ target: 'e1', text: 'Press A', waitFor: 'click', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    k.setRequirements('form', ['Name is required'])
    await k.startTour({ goal: 'press a' })
    expect(fake.of('/v1/tour/next')[0].body.screen.unmet).toEqual(['Name is required'])
    ;(document.getElementById('b') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')).toHaveLength(2), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[1].body.steps[0].outcome).toBe('offtrack')
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Press A'))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(k.tourActive).toBe(false)
    expect(fake.of('/v1/tour/finish')[0].body.outcome).toBe('closed')
  })

  it('shows a server error with Retry, and goalReached ends with outcome goal', async () => {
    document.body.innerHTML = '<main><button data-tour="a">A</button></main>'
    let fail = true
    const fake = fakeFetch({
      '/v1/tour/next': () => fail
        ? { ok: false, status: 502, statusText: 'Bad Gateway', json: async () => ({}), text: async () => '{"error":"Model unavailable"}' } as unknown as Response
        : { target: 'e1', text: 'Press A', waitFor: 'click', done: false, metrics },
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.startTour({ goal: 'press a' })
    expect(bubble()?.textContent).toContain('Model unavailable')
    fail = false
    ;[...(bubble()?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Retry')?.click()
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Press A'))

    k.goalReached()
    expect(bubble()?.textContent).toContain('You reached the goal')
    k.stopTour()
    expect(fake.of('/v1/tour/finish')[0].body).toMatchObject({ outcome: 'goal', goalReached: true, steps: 1 })
  })

  it('a URL change completes a route step', async () => {
    document.body.innerHTML = '<main><a href="/contacts" data-tour="nav">Contacts</a></main>'
    const fake = fakeFetch({
      '/v1/tour/next': () => ({ target: 'e1', text: 'Open Contacts', waitFor: 'route', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.startTour({ goal: 'contacts' })
    history.pushState({}, '', '/contacts')
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')).toHaveLength(2), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[1].body.steps[0].outcome).toBe('done')
    expect(fake.of('/v1/tour/next')[1].body.screen.route).toBe('/contacts')
    k.destroy()
    history.pushState({}, '', '/')
  })

  it('follows a target the page draws again instead of asking the model each time; a target that is gone is asked about', async () => {
    document.body.innerHTML = '<main><button data-tour="save">Save</button><button data-tour="other">Other</button></main>'
    const fake = fakeFetch({
      '/v1/tour/next': () => ({ target: 'e1', text: 'Save it.', waitFor: 'click', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.startTour({ goal: 'Save' })
    const redraw = () => { document.querySelector('main')!.innerHTML = '<button data-tour="save">Save</button><button data-tour="other">Other</button>' }
    for (let i = 0; i < 15; i++) { redraw(); await new Promise(r => setTimeout(r, 120)) }
    expect(fake.of('/v1/tour/next')).toHaveLength(1)
    ;(document.querySelector('[data-tour="save"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')).toHaveLength(2), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[1].body.steps[0].outcome).toBe('done')
    await vi.waitFor(() => expect(bubble()?.getAttribute('data-status')).toBe('step'))
    document.querySelector('[data-tour="save"]')!.remove()
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')).toHaveLength(3), { timeout: 3000 })
    expect(fake.of('/v1/tour/next')[2].body.steps[1].outcome).toBe('offtrack')
    k.destroy()
  })
})
