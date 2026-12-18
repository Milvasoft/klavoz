// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKlavoz } from '../src/index.js'
import { fakeFetch, metrics } from './helpers.js'

const bubble = () => document.querySelector('[data-klavoz-ui="tour"]')?.shadowRoot?.querySelector('.bubble') as HTMLElement | null
const press = (text: string) => ([...(bubble()?.querySelectorAll('button') ?? [])].find(b => b.textContent === text) as HTMLButtonElement).click()
const click = (id: string) => (document.getElementById(id) as HTMLElement).click()
const says = (text: string) => vi.waitFor(() => expect(bubble()?.textContent).toContain(text), { timeout: 6000 })
const steps = (...ids: string[]) => ids.map(id => ({ text: `Do ${id}`, label: id, waitFor: 'click' as const, find: () => document.getElementById(id) }))

afterEach(() => { document.body.innerHTML = '' })

describe('playSteps', () => {
  it('shows the steps in order without the server, and tells its progress at once', async () => {
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button><button id="x">X</button>'
    const fake = fakeFetch({})
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    const progress: number[] = []
    const seen: unknown[] = []
    k.on('tour:step', e => seen.push([e.number, e.mode, e.previous]))
    void k.playSteps({ title: 'T', steps: steps('a', 'b'), onProgress: i => progress.push(i) })
    await says('Do a')
    click('x')
    await vi.waitFor(() => expect(seen).toHaveLength(2), { timeout: 3000 })
    expect(bubble()?.textContent).toContain('Do a')
    click('a')
    expect(progress).toEqual([1])
    await says('Do b')
    click('b')
    await says('last recorded step')
    press('Finish')
    expect(k.tourActive).toBe(false)
    expect(seen).toEqual([[1, 'recorded', null], [1, 'recorded', 'offtrack'], [2, 'recorded', 'done'], [3, 'recorded', 'done']])
    expect(fake.calls).toHaveLength(0)
    k.destroy()
  })

  it('follows a user who does a later step, and goes on from a given step', async () => {
    document.body.innerHTML = '<button id="a">A</button><button id="b">B</button><button id="c">C</button>'
    const k = createKlavoz({ server: 'http://k.test', fetch: fakeFetch({}).fetch })
    void k.playSteps({ title: 'T', steps: steps('a', 'b', 'c') })
    await says('Do a')
    click('b')
    await says('Do c')
    void k.playSteps({ title: 'T', steps: steps('a', 'b', 'c'), from: 1 })
    await says('Do b')
    k.destroy()
  })

  it('waits for an element that comes late, and says so when it never comes', async () => {
    document.body.innerHTML = '<main></main>'
    const k = createKlavoz({ server: 'http://k.test', fetch: fakeFetch({}).fetch })
    void k.playSteps({ title: 'T', steps: steps('late', 'never') })
    setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<button id="late">L</button>') }, 300)
    await says('Do late')
    click('late')
    await says('not on the page now: Do never')
    press('Next')
    await says('last recorded step')
    k.destroy()
  }, 12000)

  it('startTour sends the caller\'s hint', async () => {
    document.body.innerHTML = '<main><button>A</button></main>'
    const fake = fakeFetch({ '/v1/tour/next': () => ({ target: null, text: 'ok', waitFor: 'none', done: true, metrics }), '/v1/tour/finish': () => ({}) })
    const k = createKlavoz({ server: 'http://k.test', fetch: fake.fetch })
    await k.startTour({ goal: 'G', hint: 'A → B' })
    expect(fake.of('/v1/tour/next')[0].body.hint).toBe('A → B')
    k.destroy()
  })
})
