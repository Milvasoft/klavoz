import type { TourNextRequest, TourStep } from '@klavoz/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { labelsEn } from '../src/labels.js'
import { STEP_TIMEOUT, TourEngine, TYPING_DONE, type TourSettings } from '../src/tour.js'
import { isWindow } from '../src/screen.js'
import { button, field, host, mount } from './react-native.js'

const metrics = { modelMs: 10, inputTokens: 100, outputTokens: 20, cost: 0.0001, model: 'mock/model', inventedTarget: false }
type Answer = Partial<TourStep> | Error

function setup(app: ReturnType<typeof mount>, answers: Answer[], settings: Partial<TourSettings> = {}) {
  const asked: TourNextRequest[] = []
  const finished: any[] = []
  const headers: any[] = []
  const urls: string[] = []
  const dialogs: unknown[] = []
  const place = { route: '/' }
  const fetcher = vi.fn(async (url: string, init: any) => {
    urls.push(url)
    headers.push(init.headers)
    const body = JSON.parse(init.body)
    const reply = (value: unknown, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(value) })
    if (url.endsWith('/finish')) { finished.push(body); return reply({ ok: true }) }
    asked.push(body)
    const a = answers.shift() ?? { target: null, text: 'End', waitFor: 'none', done: true }
    if (a instanceof Error) return reply({ error: a.message }, 429)
    return reply({ target: null, text: 'Do it', waitFor: 'click', done: false, metrics, ...a })
  })
  const engine = new TourEngine({
    settings: () => ({ server: 'http://klavoz.test/', fetch: fetcher as any, ...settings }),
    labels: () => labelsEn, root: () => app.view, route: () => place.route, onDialog: d => dialogs.push(d)
  })
  const go = (to: string) => { place.route = to; engine.routeChanged() }
  return { engine, asked, finished, headers, urls, dialogs, go }
}

const later = (ms = 6000) => vi.advanceTimersByTimeAsync(ms)
const settings = () => button('Settings', [300, 20, 40, 40], { testID: 'settings' })

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }) })
afterEach(() => { vi.useRealTimers() })

describe('TourEngine', () => {
  it('points at the control, goes on after the tap and ends when the model says so', async () => {
    const app = mount(settings())
    const t = setup(app, [{ target: 'e1', text: 'Open Settings' }], { apiKey: 'pk', appVersion: '1.2+ota7', locale: 'en' })
    const events: string[] = []
    t.engine.on('tour:step', e => events.push(`${e.number} ${e.previous}`))
    t.engine.on('tour:end', e => events.push(`end ${e.outcome}`))
    t.engine.start('  dark mode? ')
    await later()
    expect(t.engine.getView()).toMatchObject({ status: 'step', text: 'Open Settings', rect: { x: 300, y: 20 }, explains: false })
    expect(t.urls[0]).toBe('http://klavoz.test/v1/tour/next')
    expect(t.headers[0].Authorization).toBe('Bearer pk')
    expect(t.asked[0]).toMatchObject({ goal: 'dark mode?', mode: 'tagged', version: '1.2+ota7', locale: 'en', steps: [] })

    t.engine.tapped(320, 40)
    app.show(button('Dark', [0, 100, 50, 50]))
    await later()
    expect(t.asked[1]!.steps).toEqual([{ target: 'Settings', text: 'Open Settings', outcome: 'done' }])
    expect(t.engine.getView()).toMatchObject({ status: 'done', text: 'End' })
    t.engine.finish('done')
    expect(t.engine.active).toBe(false)
    expect(t.finished[0]).toMatchObject({ outcome: 'done', steps: 2, goalReached: false })
    expect(events).toEqual(['1 null', '2 done', 'end done'])
  })

  it('reads the screen again when the user taps elsewhere', async () => {
    const t = setup(mount(settings()), [{ target: 'e1' }, { target: 'e1' }])
    t.engine.start('x')
    await later()
    t.engine.tapped(10, 700)
    await later()
    expect(t.asked[1]!.steps[0]!.outcome).toBe('offtrack')
  })

  it('counts one move once: a tap and the new page it opens', async () => {
    const app = mount(settings())
    const t = setup(app, [{ target: 'e1', waitFor: 'route' }, { target: 'e1' }])
    t.engine.start('x')
    await later()
    t.engine.tapped(320, 40)
    app.show(button('Dark', [0, 100, 50, 50]))
    t.go('/settings')
    await later()
    expect(t.asked).toHaveLength(2)
    expect(t.asked[1]).toMatchObject({ steps: [{ outcome: 'done' }], screen: { route: '/settings' } })
  })

  it('waits for the user to stop typing; a tap on the field is not yet the step', async () => {
    const name = field('Name', [0, 0, 200, 40])
    const t = setup(mount(name), [{ target: 'e1', waitFor: 'input' }])
    t.engine.start('x')
    await later()
    t.engine.tapped(20, 20)
    await later(3000)
    expect(t.asked).toHaveLength(1)
    const type = (n: number) => { name.stateNode.canonical.currentProps = { ...name.memoizedProps, mostRecentEventCount: n } }
    type(1)
    await later(TYPING_DONE - 300)
    type(2)
    await later(TYPING_DONE - 300)
    expect(t.asked).toHaveLength(1)
    await later()
    expect(t.asked[1]!.steps[0]!.outcome).toBe('done')
  })

  it('follows a control that moves, and reads again when it is gone', async () => {
    const target = settings()
    const app = mount(target)
    const t = setup(app, [{ target: 'e1' }, { target: 'e1' }])
    t.engine.start('x')
    await later()
    target.at = [200, 20, 40, 40]
    await later(300)
    expect(t.engine.getView().rect).toMatchObject({ x: 200 })
    target.at = null
    app.show(button('Other', [0, 0, 50, 50]))
    await later()
    expect(t.asked[1]!.steps[0]!.outcome).toBe('offtrack')
  })

  it('asks again when a dialog opened while the model was answering', async () => {
    const app = mount(settings())
    const t = setup(app, [{ target: 'e1', text: 'Old' }, { target: 'e1', text: 'New' }])
    const dialog = () => host('RCTModalHostView', {}, null, button('Allow', [100, 400, 80, 40]))
    t.engine.start('x')
    const stop = t.engine.subscribe(() => undefined)
    const spy = vi.spyOn(t.asked, 'push').mockImplementationOnce(function (this: any, ...items: any[]) {
      app.show(settings(), dialog())
      return Array.prototype.push.apply(t.asked, items)
    })
    await later()
    expect(t.asked).toHaveLength(2)
    expect(t.asked[1]!.screen.elements.map(e => e.label)).toEqual(['Allow'])
    expect(t.engine.getView().text).toBe('New')
    spy.mockRestore()
    stop()
  })

  it('tells the app about the dialog a step is for', async () => {
    const t = setup(mount(host('RCTModalHostView', {}, null, button('Allow', [100, 400, 80, 40]))), [{ target: 'e1' }])
    t.engine.start('x')
    await later()
    expect(t.dialogs.map(isWindow)).toEqual([true])
  })

  it('shows what the server says went wrong and retries', async () => {
    const t = setup(mount(settings()), [new Error('Too many requests.'), { target: 'e1' }])
    t.engine.start('x')
    await later()
    expect(t.engine.getView()).toMatchObject({ status: 'error', text: 'Too many requests.' })
    t.engine.go()
    await later()
    expect(t.engine.getView().status).toBe('step')
  })

  it('pauses when nobody moves', async () => {
    const t = setup(mount(settings()), [{ target: 'e1' }, { target: 'e1' }])
    t.engine.start('x')
    await later()
    await later(STEP_TIMEOUT)
    expect(t.engine.getView().status).toBe('timeout')
    t.engine.go()
    await later()
    expect(t.asked[1]!.steps[0]!.outcome).toBe('timeout')
  })

  it('ends a tour that only explains the same screen', async () => {
    const talk = { target: null, text: 'Look', waitFor: 'none' as const }
    const t = setup(mount(settings()), [talk, talk, talk])
    t.engine.start('x')
    for (let i = 0; i < 2; i += 1) { await later(); t.engine.go() }
    await later()
    expect(t.engine.getView().status).toBe('done')
  })

  it('knows what the app reported, and the goal it reached', async () => {
    const t = setup(mount(settings()), [{ target: 'e1' }, { target: 'e1' }])
    t.engine.setRequirements('form', ['Pick a list'])
    t.engine.start('x')
    await later()
    expect(t.asked[0]!.screen.unmet).toEqual(['Pick a list'])
    t.engine.setRequirements('form', [])
    t.engine.report('list saved')
    await later()
    expect(t.asked[1]!.screen).toMatchObject({ unmet: [], state: 'done during this tour: list saved' })
    t.engine.goalReached()
    expect(t.engine.getView()).toMatchObject({ status: 'reached', rect: null })
    await later()
    expect(t.asked).toHaveLength(2)
    t.engine.finish('closed')
    expect(t.finished[0]).toMatchObject({ outcome: 'goal', goalReached: true })
  })

  it('leaves the testIDs out in untagged mode and stops at once when closed', async () => {
    const t = setup(mount(settings()), [{ target: 'e1' }], { mode: 'untagged' })
    t.engine.start('x')
    await later()
    expect(t.asked[0]).toMatchObject({ mode: 'untagged', screen: { elements: [{ tour: null }] } })
    t.engine.tapped(320, 40)
    t.engine.finish('closed')
    await later()
    expect(t.asked).toHaveLength(1)
  })
})
