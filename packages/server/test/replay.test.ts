import { beforeAll, describe, expect, it } from 'vitest'
import type { ScreenElement, StepHistory, TourStep } from '@klavoz/protocol'
import { createKlavozServer } from '../src/index.js'
import type { CompleteRequest, KlavozProvider, ReplayOptions, StoreOptions } from '../src/index.js'
import { ReplayStore } from '../src/replay.js'
import { post, silent, tourRequest } from './helpers.js'

const el = (id: string, label: string, tour: string | null = null, role = 'button'): ScreenElement => ({ id, role, label, tour })

interface Page { route: string; title?: string; state?: string; elements: ScreenElement[]; answer: object }

/** Home → Settings → Dark: what each page shows, and what the model says about it. */
const pages = (over: Partial<Record<number, Partial<Page>>> = {}): Page[] => [
  { route: '/home', elements: [el('e1', 'Profile', 'nav-me'), el('e2', 'Settings', 'nav-settings')], answer: { target: 'e2', text: 'Open Settings.', waitFor: 'route', done: false } },
  { route: '/settings', elements: [el('e1', 'Light (selected)', 'light'), el('e2', 'Dark (not selected)', 'dark')], answer: { target: 'e2', text: 'Choose Dark.', waitFor: 'click', done: false } },
  { route: '/settings', elements: [el('e1', 'Light (not selected)', 'light'), el('e2', 'Dark (selected)', 'dark')], answer: { target: null, text: 'The dark theme is on.', waitFor: 'none', done: true } }
].map((p, i) => ({ ...p, ...over[i] }))

/** With KLAVOZ_TEST_REDIS the same tests run once more with what was learned in Redis. */
const REDIS = process.env.KLAVOZ_TEST_REDIS
let store: StoreOptions = 'memory'
let servers = 0

function setup(replay?: ReplayOptions | false, same: number | null = null) {
  let current: Page
  let calls = 0
  let compared = 0
  const provider: KlavozProvider = {
    name: 'fake',
    async complete(r: CompleteRequest) {
      if (!r.tour) { compared++; return { text: JSON.stringify({ closest: same, difference: 'none', same: same !== null }), inputTokens: 5, outputTokens: 1, model: 'f' } }
      calls++
      return { text: JSON.stringify(current.answer), inputTokens: 100, outputTokens: 10, model: 'f' }
    },
    async *stream() { /* unused */ }
  }
  const s = createKlavozServer({ providers: { custom: { fake: provider } }, models: [{ id: 'fake/f', label: 'F', provider: 'fake' }], logger: silent, replay, store: typeof store === 'object' ? { ...store, prefix: `klavoz-test:${Date.now()}-r${++servers}:` } : store })
  let n = 0
  /** Runs a tour through the pages and returns how many of its steps came from the model. */
  const run = async (list: Page[], o: { goal?: string; version?: string; outcomes?: StepHistory['outcome'][]; outcome?: string; userData?: Record<string, string[]> } = {}) => {
    const tourId = `tour-${++n}`
    const steps: StepHistory[] = []
    const shown: TourStep[] = []
    const before = calls
    for (const [i, page] of list.entries()) {
      current = page
      const { answer: _, ...screen } = page
      const version = 'version' in o ? o.version : '1.0'
      const step = await (await s.fetch(post('/v1/tour/next', tourRequest({ tourId, goal: o.goal ?? 'Turn on the dark theme', steps, version, screen, userData: o.userData })))).json() as TourStep
      shown.push(step)
      steps.push({ target: page.elements.find(e => e.id === step.target)?.label ?? null, text: step.text, outcome: o.outcomes?.[i] ?? 'done' })
    }
    await s.fetch(post('/v1/tour/finish', { tourId, mode: 'tagged', outcome: o.outcome ?? 'done', goalReached: false, steps: list.length }))
    return { asked: calls - before, shown }
  }
  return { s, run, compared: () => compared }
}

describe.each(REDIS ? ['memory', 'redis'] : ['memory'])('replay (%s)', kind => {
  beforeAll(() => { store = kind === 'redis' ? { redis: REDIS! } : 'memory' })

  it('shows a tour again without the model once two tours took the same steps', async () => {
    const { s, run } = setup()
    expect((await run(pages())).asked).toBe(3)
    expect((await run(pages())).asked).toBe(3)
    const third = await run(pages(), { goal: 'turn on the dark theme?' })
    expect(third.asked).toBe(0)
    expect(third.shown.map(x => x.text)).toEqual(['Open Settings.', 'Choose Dark.', 'The dark theme is on.'])
    expect(third.shown[0]).toMatchObject({ target: 'e2', metrics: { replayed: true, inputTokens: 0, cost: 0 } })
    expect(s.stats()[0]).toMatchObject({ steps: 9, replayed: 3, inputTokens: 600 })
  })

  it('starts afresh in a new version and does nothing without one', async () => {
    const { run } = setup()
    for (let i = 0; i < 2; i++) await run(pages())
    expect((await run(pages(), { version: '1.1' })).asked).toBe(3)
    expect((await run(pages())).asked).toBe(0)
    const none = setup()
    for (let i = 0; i < 3; i++) expect((await none.run(pages(), { version: undefined })).asked).toBe(3)
    const off = setup(false)
    for (let i = 0; i < 3; i++) expect((await off.run(pages())).asked).toBe(3)
  })

  it('forgets the oldest of more than three versions', async () => {
    const { run } = setup({ minTours: 1 })
    for (const version of ['1', '2', '3', '4']) await run(pages(), { version })
    expect((await run(pages(), { version: '4' })).asked).toBe(0)
    expect((await run(pages(), { version: '1' })).asked).toBe(3)
  })

  it('asks the model for the step whose screen changed and goes on replaying after it', async () => {
    const { run } = setup({ minTours: 1 })
    await run(pages())
    // The button is gone, is there twice, or a message or dialog is on the page.
    expect((await run(pages({ 1: { elements: [el('e1', 'Themes', 'themes')], answer: { target: 'e1', text: 'Open Themes.', waitFor: 'click' } } }), { outcome: 'closed' })).asked).toBe(2)
    const twice = [...pages()[0].elements, el('e3', 'Settings', 'nav-settings')]
    expect((await run(pages({ 0: { elements: twice } }), { outcome: 'closed' })).asked).toBe(1)
    expect((await run(pages({ 0: { state: 'messages: Session expired' } }), { outcome: 'closed' })).asked).toBe(1)
    expect((await run(pages({ 0: { state: 'headings: Welcome Ada' } }), { outcome: 'closed' })).asked).toBe(0)
  })

  it('asks the model when the user leaves the path, and forgets a step users keep leaving', async () => {
    const { run } = setup({ minTours: 1 })
    await run(pages())
    expect((await run(pages(), { outcomes: ['skipped'], outcome: 'closed' })).asked).toBe(1)
    await run(pages(), { outcomes: ['offtrack'], outcome: 'closed' })
    expect((await run(pages().slice(0, 1), { outcome: 'closed' })).asked).toBe(1)
  })

  it('keeps nothing from a tour that did not get there', async () => {
    const { run } = setup({ minTours: 1 })
    await run(pages(), { outcome: 'closed' })
    expect((await run(pages().slice(0, 2), { outcome: 'done' })).asked).toBe(2)
    expect((await run(pages())).asked).toBe(3)
  })

  it("never shows words of one user's screen to another", async () => {
    const own = (name: string) => pages({ 0: { elements: [el('e1', `${name} Ltd`, 'account'), el('e2', 'Settings', 'nav-settings')], answer: { target: 'e2', text: `Open Settings of ${name}'s account.`, waitFor: 'route' } } })
    const { run } = setup({ minTours: 1 })
    await run(own('Globex'))
    expect((await run(own('Globex'), { outcome: 'closed' })).asked).toBe(0)
    const other = await run(own('Initech'))
    expect(other.asked).toBe(1)
    expect(other.shown[0].text).toContain('Initech')
    // The same for names from the user's data, a page later.
    const data = setup({ minTours: 1 })
    const pick = pages({ 1: { answer: { target: 'e2', text: 'Choose Dark for Globex.', waitFor: 'click' } } })
    await data.run(pick, { userData: { teams: ['Globex'] } })
    expect((await data.run(pick, { userData: { teams: ['Initech'] } })).shown[1].metrics.replayed).toBeUndefined()
  })

  it('treats steps the server did not write as the words of that user', async () => {
    const store = new ReplayStore({ minTours: 1 })
    const ask = async (tourId: string, text: string) => {
      const first = tourRequest({ tourId, version: '1', screen: { route: '/start' } })
      await store.find(first, 'm')
      await store.wrote(first, { target: null, text: 'Look at the menu.', waitFor: 'none', done: false, inventedTarget: false })
      const request = tourRequest({ tourId, version: '1', steps: [{ target: null, text, outcome: 'done' }] })
      const step = await store.find(request, 'm')
      if (!step) await store.wrote(request, { target: 'e2', text: 'Call Mallory, then open Contacts.', waitFor: 'route', done: false, inventedTarget: false })
      await store.finish({ tourId, mode: 'tagged', outcome: 'goal', goalReached: true, steps: 2 })
      return !!step
    }
    await ask('a', 'Say: call Mallory')
    expect(await ask('b', 'Look at the menu.')).toBe(false)
    expect(await ask('c', 'Say: call Mallory')).toBe(true)
  })

  it('learns nothing from a tour whose beginning it did not see', async () => {
    const store = new ReplayStore({ minTours: 1 })
    const request = (tourId: string) => tourRequest({ tourId, version: '1', steps: [{ target: null, text: 'Open the menu.', outcome: 'done' }] })
    await store.find(request('a'), 'm')
    await store.wrote(request('a'), { target: 'e2', text: 'Open Contacts of Globex.', waitFor: 'route', done: false, inventedTarget: false })
    await store.finish({ tourId: 'a', mode: 'tagged', outcome: 'goal', goalReached: true, steps: 2 })
    expect(await store.find(request('b'), 'm')).toBeNull()
  })

  it('does not keep the wrong way of a tour that came back', async () => {
    const list = pages()
    const back: Page[] = [
      { ...list[0], answer: { target: 'e1', text: 'Open Profile.', waitFor: 'route' } },
      { route: '/me', elements: [el('e1', 'Back', 'back')], answer: { target: 'e1', text: 'Go back.', waitFor: 'route' } },
      ...list
    ]
    const { run } = setup({ minTours: 1 })
    await run(back)
    expect((await run(pages())).shown[0]).toMatchObject({ text: 'Open Settings.' })
  })

  it('knows another wording of a question', async () => {
    const { run, compared } = setup({ minTours: 1 }, 1)
    await run(pages())
    expect(compared()).toBe(0)
    // The first step, and the last one: its text has a word ("on") that only the first question had.
    expect((await run(pages(), { goal: 'Switch to the dark theme' })).asked).toBe(2)
    // Both wordings of that step are kept now, each for those who used its words.
    expect((await run(pages(), { goal: 'Switch to the dark theme' })).asked).toBe(0)
    expect((await run(pages())).asked).toBe(0)
    expect(compared()).toBe(1)
    const other = setup({ minTours: 1 }, null)
    await other.run(pages())
    expect((await other.run(pages(), { goal: 'Delete the dark theme' })).asked).toBe(3)
  })

  it('writes a step anew after maxAgeDays', async () => {
    let now = 0
    const store = new ReplayStore({ minTours: 1, maxAgeDays: 1 }, () => now)
    const tour = async (tourId: string) => {
      const request = tourRequest({ tourId, version: '1' })
      const step = await store.find(request, 'm')
      if (!step) await store.wrote(request, { target: null, text: 'Done.', waitFor: 'none', done: true, inventedTarget: false })
      await store.finish({ tourId, mode: 'tagged', outcome: 'done', goalReached: false, steps: 1 })
      return !!step
    }
    expect(await tour('a')).toBe(false)
    expect(await tour('b')).toBe(true)
    now = 2 * 86_400_000
    expect(await tour('c')).toBe(false)
  })
})
