// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKlavoz, mayAct } from '../src/index.js'
import { fakeFetch, metrics } from './helpers.js'

const shadow = (kind: string) => document.querySelector(`[data-klavoz-ui="${kind}"]`)?.shadowRoot ?? null
const bubble = () => shadow('tour')?.querySelector('.bubble') as HTMLElement | null
const buttons = (root: ParentNode | null | undefined) => [...(root?.querySelectorAll('button') ?? [])] as HTMLButtonElement[]
const press = (root: ParentNode | null | undefined, name: string) => {
  const b = buttons(root).find(x => x.textContent === name || x.getAttribute('aria-label') === name)
  if (!b) throw new Error(`no button ${name}`)
  b.click()
}

afterEach(() => { document.body.innerHTML = ''; localStorage.clear() })

const config = (handoff: boolean) => ({ models: [], defaultModel: 'm', tourModel: 'm', features: { chat: true, tour: true, ...(handoff ? { handoff: true } : {}) } })

describe('do it for me', () => {
  it('clicks safe steps itself, leaves typing and risky steps to the user, and can be paused', async () => {
    document.body.innerHTML = '<main><button data-tour="nav-deals">Deals</button><input aria-label="Name"><button data-tour="deal-delete">Delete deal</button></main>'
    const answers = [
      { target: 'e1', text: 'Open Deals.', waitFor: 'click', done: false, metrics },
      { target: 'e2', text: 'Type a name.', waitFor: 'input', done: false, metrics },
      { target: 'e3', text: 'Delete it.', waitFor: 'click', done: false, metrics }
    ]
    const fake = fakeFetch({ '/v1/tour/next': () => answers.shift(), '/v1/tour/finish': () => ({ ok: true }), '/v1/config': () => config(false) })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en', mode: 'untagged' })
    const clicked = vi.fn()
    document.querySelector('[data-tour="nav-deals"]')!.addEventListener('click', clicked)
    const deleted = vi.fn()
    document.querySelector('[data-tour="deal-delete"]')!.addEventListener('click', deleted)

    await k.startTour({ goal: 'Delete a deal', act: true })
    expect(bubble()?.textContent).toContain('Doing it for you')
    await vi.waitFor(() => expect(clicked).toHaveBeenCalled(), { timeout: 3000 })
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Type a name.'), { timeout: 3000 })
    expect(bubble()?.textContent).toContain('This one is yours to do.')

    const input = document.querySelector('input')!
    input.value = 'Acme'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Delete it.'), { timeout: 4000 })
    expect(bubble()?.textContent).toContain('This one is yours to do.')
    await new Promise(r => setTimeout(r, 1400))
    expect(deleted).not.toHaveBeenCalled()

    press(bubble(), 'Pause')
    expect(bubble()?.textContent).not.toContain('This one is yours')
    k.destroy()
  }, 15_000)

  it('mayAct refuses fields, risky words in English and Turkish, and data-tour-act=never', () => {
    document.body.innerHTML = `<button id="a">Save</button><button id="b">Sil</button><button id="c">Ödeme yap</button>
      <input id="d"><div data-tour-act="never"><button id="e">Next</button></div><button id="f" data-tour="invoice-send">Go</button>`
    const el = (id: string) => document.getElementById(id)
    expect(mayAct(el('a'))).toBe(true)
    expect(['b', 'c', 'd', 'e', 'f'].map(id => mayAct(el(id)))).toEqual([false, false, false, false, false])
  })
})

describe('handoff to support', () => {
  it('offers a form in the bubble and sends the goal, the steps and the user to the server', async () => {
    document.body.innerHTML = '<main><button data-tour="x">Export</button></main>'
    const fake = fakeFetch({
      '/v1/config': () => config(true),
      '/v1/tour/next': () => ({ target: 'e1', text: 'Click Export.', waitFor: 'click', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true }),
      '/v1/handoff': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en', handoff: { user: { email: 'ali@example.com' } } })
    const sent = vi.fn()
    k.on('handoff:sent', sent)
    await k.startTour({ goal: 'Export my deals' })
    await vi.waitFor(() => expect(buttons(bubble()).some(b => b.getAttribute('aria-label') === 'Write to support')).toBe(true))
    press(bubble(), 'Write to support')
    const area = bubble()!.querySelector('textarea')!
    area.value = 'There is no export'
    area.dispatchEvent(new Event('input'))
    press(bubble(), 'Send')
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Sent.'))
    const body = fake.of('/v1/handoff')[0].body
    expect(body).toMatchObject({ goal: 'Export my deals', note: 'There is no export', outcome: 'open', user: { email: 'ali@example.com' } })
    expect(body.steps).toEqual([{ target: 'Click Export.', text: 'Click Export.', outcome: null }].map(s => ({ ...s, target: expect.anything() })))
    expect(sent).toHaveBeenCalled()
    k.destroy()
  })

  it('is not offered when neither the server nor the app handles it', async () => {
    document.body.innerHTML = '<main><button>Export</button></main>'
    const fake = fakeFetch({
      '/v1/config': () => config(false),
      '/v1/tour/next': () => { throw new Error('boom') },
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en' })
    await k.startTour({ goal: 'Anything' })
    await vi.waitFor(() => expect(bubble()?.getAttribute('data-status')).toBe('error'))
    expect(buttons(bubble()).map(b => b.textContent)).not.toContain('Write to support')
    k.destroy()
  })

  it('sends the goal, page and last step with the end of a tour, for the report', async () => {
    document.body.innerHTML = '<main><button>Export</button></main>'
    const fake = fakeFetch({
      '/v1/config': () => config(false),
      '/v1/tour/next': () => ({ target: 'e1', text: 'Click Export.', waitFor: 'click', done: false, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en', mask: t => t.replace(/ACME-\d+/g, '[ref]') })
    await k.startTour({ goal: 'Export order ACME-42' })
    await vi.waitFor(() => expect(bubble()?.textContent).toContain('Click Export.'))
    k.stopTour()
    expect(fake.of('/v1/tour/next')[0].body.goal).toBe('Export order [ref]')
    expect(fake.of('/v1/tour/finish')[0].body).toMatchObject({ goal: 'Export order [ref]', lastStep: 'Click Export.', outcome: 'closed' })
    k.destroy()
  })
})

describe('preview and masking', () => {
  it('shows what would be sent, with the app mask over every text', () => {
    document.body.innerHTML = '<main><h1>Invoice ACME-9</h1><button>Pay ACME-9</button><button>Mail ali@example.com</button></main>'
    const k = createKlavoz({ server: 'http://k.test', fetch: fakeFetch({}).fetch, mode: 'untagged', mask: t => t.replace(/ACME-\d+/g, '[ref]') })
    const req = k.preview('Pay ACME-9')
    expect(req.goal).toBe('Pay [ref]')
    const labels = req.screen.elements.map(e => e.label)
    expect(labels).toContain('Pay [ref]')
    expect(labels).toContain('Mail [email]')
    expect(JSON.stringify(req)).not.toContain('ACME-9')
    k.destroy()
  })
})

describe('assist', () => {
  it('offers help after clicks on the same thing and starts a tour with what the user writes', async () => {
    document.body.innerHTML = '<main><button id="b">Save</button></main>'
    const fake = fakeFetch({
      '/v1/config': () => config(false),
      '/v1/tour/next': () => ({ target: null, text: 'Here.', waitFor: 'none', done: true, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en', assist: true })
    const stuck = vi.fn()
    k.on('assist:stuck', stuck)
    const b = document.getElementById('b')!
    for (let i = 0; i < 4; i++) b.click()
    expect(stuck).toHaveBeenCalledWith(expect.objectContaining({ reason: 'rage-click', detail: 'Save' }))
    const card = shadow('assist')
    expect(card?.textContent).toContain('Need a hand?')
    const input = card!.querySelector('input') as HTMLInputElement
    input.value = 'Save my contact'
    press(card, 'Show me')
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')[0]?.body.goal).toBe('Save my contact'))
    expect(shadow('assist')).toBeNull()

    // Once per page within the cooldown.
    k.stopTour()
    for (let i = 0; i < 4; i++) b.click()
    expect(stuck).toHaveBeenCalledTimes(1)
    k.destroy()
  })

  it('offers help when the same error comes twice, and the app can show its own', async () => {
    document.body.innerHTML = '<main></main>'
    const onStuck = vi.fn(() => false as const)
    const k = createKlavoz({ server: 'http://k.test', fetch: fakeFetch({}).fetch, assist: { onStuck } })
    const main = document.querySelector('main')!
    for (let i = 0; i < 2; i++) {
      const alert = document.createElement('p')
      alert.setAttribute('role', 'alert')
      alert.textContent = 'Name is required'
      main.append(alert)
      await new Promise(r => setTimeout(r, 20))
      alert.remove()
      await new Promise(r => setTimeout(r, 20))
    }
    await vi.waitFor(() => expect(onStuck).toHaveBeenCalledWith(expect.objectContaining({ reason: 'repeated-error', detail: 'Name is required' })))
    expect(shadow('assist')).toBeNull()
    k.destroy()
  })
})

describe('announce', () => {
  it('shows what is new once per id and starts a tour for an item', async () => {
    document.body.innerHTML = '<main></main>'
    const fake = fakeFetch({
      '/v1/config': () => config(false),
      '/v1/tour/next': () => ({ target: null, text: 'Here.', waitFor: 'none', done: true, metrics }),
      '/v1/tour/finish': () => ({ ok: true })
    })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch, locale: 'en' })
    k.announce({ id: '2.4.0', items: [{ text: 'Export to Excel', goal: 'Export deals to Excel', hint: 'Deals, then Export' }, { text: 'Faster search' }] })
    const card = shadow('announce')
    expect(card?.textContent).toContain("What's new")
    expect(buttons(card).filter(b => b.textContent === 'Show me')).toHaveLength(1)
    press(card, 'Show me')
    await vi.waitFor(() => expect(fake.of('/v1/tour/next')[0]?.body).toMatchObject({ goal: 'Export deals to Excel', hint: 'Deals, then Export' }))
    k.stopTour()

    k.announce({ id: '2.4.0', items: [{ text: 'Export to Excel' }] })
    expect(shadow('announce')).toBeNull()
    k.destroy()
  })
})
