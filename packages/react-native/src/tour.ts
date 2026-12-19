/**
 * The tour loop on React Native: one step at a time from the screen as it is now. It points at the control, waits for
 * the user to do it, then reads the screen again. It shows; it never taps.
 */
import {
  MAX_STEPS, type StepHistory, type StepOutcome, type TourEndOutcome, type TourFinishRequest, type TourMode,
  type TourNextRequest, type TourStep
} from '@klavoz/protocol'
import { post } from './http.js'
import type { Labels } from './labels.js'
import { bringIntoView, fieldState, findAgain, readScreen, rectOf, type Rect, type ScreenRead, type Target } from './screen.js'

export const SETTLE = 700
export const STEP_TIMEOUT = 90_000
export const TYPING_DONE = 1500
/** How long a step waits for its control when the app takes it away: a redraw puts an equal one back. */
export const REDRAW = 1000
/** How many explanations in a row about an unchanged screen; the last one ends the tour. */
export const MAX_TALK = 3
const FOLLOW = 120

export interface TourView {
  status: 'idle' | 'loading' | 'step' | 'done' | 'reached' | 'timeout' | 'error'
  text: string
  number: number
  /** Where the control is, in window coordinates; null when the step points at nothing. */
  rect: Rect | null
  /** The step only explains: the user goes on with Next. */
  explains: boolean
}

export const IDLE: TourView = { status: 'idle', text: '', number: 0, rect: null, explains: false }

export interface KlavozEvents {
  'tour:start': { tourId: string; goal: string }
  'tour:step': {
    tourId: string; step: TourStep; number: number; screenMs: number; elements: number; mode: 'tagged' | 'untagged'
    /** What the user did with the step before this one. */
    previous: StepOutcome | null
  }
  'tour:end': { tourId: string; outcome: TourEndOutcome; goalReached: boolean; steps: number }
  'tour:error': { tourId: string; message: string }
}

export interface TourSettings {
  /** Base URL of a Klavoz server; the endpoints are under /v1. A phone cannot reach your computer's localhost. */
  server: string
  /** Public project key, sent as Authorization: Bearer. */
  apiKey?: string
  /** untagged leaves the testIDs out; default auto. */
  mode?: TourMode
  /** Language of the step texts, such as en or tr; the goal's language when absent. */
  locale?: string
  /** Names from the user's own data, keyed by kind: { lists: ['Groceries'] }. */
  userData?: Record<string, string[]>
  /**
   * Version of your app together with the id of the over-the-air update it runs. With it the server shows steps that
   * already led other users there again, without asking the model; a new version starts afresh.
   */
  appVersion?: string
  /** testIDs of areas that are never read, with everything in them. */
  ignore?: string[]
  /** Writes every screen read and step to the console. */
  debug?: boolean
  fetch?: typeof fetch
}

export interface TourDeps {
  settings: () => TourSettings
  labels: () => Labels
  /** Any mounted view of the app. */
  root: () => unknown
  route: () => string
  /** The read found this dialog in front; for a warning while developing. */
  onDialog?: (dialog: unknown) => void
}

interface Current {
  id: string
  goal: string
  model?: string
  hint?: string
  mode: 'tagged' | 'untagged'
  steps: StepHistory[]
  last: { target: string | null; text: string } | null
  talk: { view: string; times: number } | null
  shown: number
  goalReached: boolean
  reports: string[]
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const bare = (label: string) => label.replace(/ \([a-z ]+\)$/, '')
const far = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height) > 1

export class TourEngine {
  private view: TourView = IDLE
  private readonly watchers = new Set<() => void>()
  private readonly handlers = new Map<keyof KlavozEvents, Set<(payload: never) => void>>()
  private readonly requirements = new Map<string, string[]>()
  private tour: Current | null = null
  /** Grows with every call of next: an older one that is still waiting gives up. */
  private turn = 0
  private target: Target | null = null
  private waitFor: TourStep['waitFor'] = 'none'
  private controller: AbortController | null = null
  private timeout: ReturnType<typeof setTimeout> | undefined
  private typing: ReturnType<typeof setTimeout> | undefined
  private follower: ReturnType<typeof setInterval> | undefined
  private lostAt = 0
  private field: string | null = null
  /** The page the step shown was written for. */
  private before: { route: string; body: string[] } | null = null

  constructor(private readonly deps: TourDeps) {}

  // ---------- for the UI ----------

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher)
    return () => { this.watchers.delete(watcher) }
  }

  getView = (): TourView => this.view

  get active(): boolean {
    return !!this.tour
  }

  on<E extends keyof KlavozEvents>(event: E, handler: (payload: KlavozEvents[E]) => void): () => void {
    let set = this.handlers.get(event)
    if (!set) this.handlers.set(event, (set = new Set()))
    set.add(handler as (payload: never) => void)
    return () => { this.handlers.get(event)?.delete(handler as (payload: never) => void) }
  }

  // ---------- what the app and the user do ----------

  start(goal: string, options: { model?: string; hint?: string } = {}): void {
    const text = goal.trim()
    if (!text) return
    if (this.tour) this.finish('restarted')
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    this.tour = {
      id, goal: text, model: options.model, hint: options.hint?.trim() || undefined, mode: 'tagged', steps: [], last: null,
      talk: null, shown: 0, goalReached: false, reports: []
    }
    this.log(`goal: ${text}`)
    this.emit('tour:start', { tourId: id, goal: text })
    void this.next(null)
  }

  finish(outcome: TourEndOutcome): void {
    const tour = this.tour
    if (!tour) return
    // Closing after the app reported the goal still counts as reaching it.
    const final: TourEndOutcome = tour.goalReached && outcome === 'closed' ? 'goal' : outcome
    this.tour = null
    this.turn += 1
    this.controller?.abort()
    this.clear()
    const end = { outcome: final, goalReached: tour.goalReached, steps: tour.shown }
    const body: TourFinishRequest = { tourId: tour.id, mode: tour.mode, ...end }
    post(this.deps.settings(), '/tour/finish', body).catch(() => { /* stats only */ })
    this.before = null
    this.set(IDLE)
    this.emit('tour:end', { tourId: tour.id, ...end })
  }

  /** The app reached the goal: the tour shows it and ends on Finish. */
  goalReached(): void {
    if (!this.tour) return
    this.tour.goalReached = true
    this.turn += 1
    this.controller?.abort()
    this.clear()
    this.set({ ...this.view, status: 'reached', text: this.deps.labels().goalReached, rect: null })
  }

  /** Something happened that may or may not be the goal: the next step is written knowing it. */
  report(fact: string): void {
    const text = fact.trim()
    const tour = this.tour
    if (!text || !tour) return
    if (!tour.reports.includes(text)) tour.reports.push(text)
    if (this.view.status === 'step') void this.next('done')
    else if (this.view.status === 'done') tour.goalReached = true
    // A step is being written without knowing it: it is asked again.
    else if (this.view.status === 'loading') void this.next(null)
  }

  setRequirements(key: string, list: string[]): void {
    if (list.length) this.requirements.set(key, [...list])
    else this.requirements.delete(key)
  }

  /** The user tapped the app at this point of the window. */
  tapped(x: number, y: number): void {
    if (this.view.status !== 'step') return
    const r = this.view.rect
    const hit = !!r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
    this.log(`tap ${hit ? 'on' : 'off'} target`)
    // A tap only opens a field; it is done when the user stops typing.
    if (hit && (this.waitFor === 'input' || this.field !== null)) return
    void this.next(hit ? 'done' : 'offtrack')
  }

  routeChanged(): void {
    this.log(`route ${this.deps.route()}`)
    if (this.view.status === 'step') void this.next(this.waitFor === 'route' || this.waitFor === 'click' ? 'done' : 'offtrack')
  }

  /** Next, Skip or Retry. */
  go(): void {
    const { status, explains } = this.view
    if (status === 'step') void this.next(explains ? 'done' : 'skipped')
    else if (status === 'timeout') void this.next('timeout')
    else if (status === 'error') void this.next(null)
  }

  // ---------- the loop ----------

  // Asks for the next step; outcome says what the user did with the one shown.
  private async next(outcome: StepHistory['outcome']): Promise<void> {
    const tour = this.tour
    if (!tour || this.view.status === 'reached') return
    const turn = (this.turn += 1)
    const stale = () => this.turn !== turn
    this.controller?.abort()
    const controller = (this.controller = new AbortController())
    if (outcome && tour.last) tour.steps.push({ ...tour.last, outcome })
    tour.last = null
    this.clear()
    this.set({ ...this.view, status: 'loading', rect: null, text: '' })
    if (tour.shown >= MAX_STEPS) return this.finish('limit')

    await sleep(outcome ? SETTLE : 100)
    if (stale()) return
    await this.settled(outcome === 'done', stale)
    if (stale()) return

    try {
      let read: ScreenRead
      let step: TourStep
      for (let tries = 1; ; tries += 1) {
        read = this.read()
        this.before = this.page()
        const mode = this.modeOf(read)
        tour.mode = mode
        const screen = { ...read.screen }
        if (tour.reports.length) screen.state = [`done during this tour: ${tour.reports.slice(-5).join(', ')}`, screen.state].filter(Boolean).join('; ')
        if (mode === 'untagged') screen.elements = screen.elements.map(e => ({ ...e, tour: null }))
        const { userData, locale, appVersion } = this.deps.settings()
        const request: TourNextRequest = {
          tourId: tour.id, goal: tour.goal, mode, screen, steps: tour.steps, screenMs: read.ms, model: tour.model,
          hint: tour.hint, userData, locale, version: appVersion
        }
        step = await post<TourStep>(this.deps.settings(), '/tour/next', request, controller.signal)
        if (stale()) return
        // A dialog opened or closed while the model was answering: the answer is about a screen that is gone.
        const now = this.read()
        if (tries > 1 || (now.dialog === read.dialog && now.screen.route === read.screen.route)) break
        this.log('the screen changed meanwhile, asking again')
        await sleep(400)
        if (stale()) return
      }
      await this.show(tour, read, step, outcome, stale)
    } catch (error) {
      if (stale()) return
      const message = error instanceof Error && error.message ? error.message : this.deps.labels().error
      this.log(`error ${message}`)
      this.set({ ...this.view, status: 'error', text: message, rect: null })
      this.emit('tour:error', { tourId: tour.id, message })
    } finally {
      if (this.controller === controller) this.controller = null
    }
  }

  // Waits until two looks in a row are the same: a page or sheet may still be coming in. After a tap the old page can
  // stay in the tree for a while (a tab drawn for the first time), so a page that looks as before is waited for longer.
  private async settled(tapped: boolean, stale: () => boolean): Promise<void> {
    const from = Date.now()
    for (let was = ''; !stale();) {
      const now = this.signature()
      const page = this.page()
      const same = tapped && !!this.before && this.before.body.every(e => page.body.includes(e))
      const patience = same ? (page.route === this.before?.route ? 1500 : 4000) : 0
      const waited = Date.now() - from
      if ((now === was && waited >= patience && !this.read().opening) || waited > 5000) return
      was = now
      await sleep(200)
    }
  }

  private async show(tour: Current, read: ScreenRead, answer: TourStep, previous: StepOutcome | null, stale: () => boolean): Promise<void> {
    let step = answer
    if (read.dialog) this.deps.onDialog?.(read.dialog)
    const { screen } = read
    // The same screen explained again and again: the model has nothing left to show, so the tour ends here.
    const view = JSON.stringify([screen.route, screen.state, screen.elements.map(e => e.label)])
    tour.talk = step.target || step.done ? null : { view, times: tour.talk?.view === view ? tour.talk.times + 1 : 1 }
    if (tour.talk && tour.talk.times >= MAX_TALK) step = { ...step, done: true }
    if (step.done && tour.reports.length) tour.goalReached = true
    tour.shown += 1
    const element = screen.elements.find(e => e.id === step.target)
    const target = step.target ? read.map.get(step.target) ?? null : null
    // Ids are only valid for one read: the history names the control by its label.
    tour.last = { target: element ? element.label || element.tour || null : null, text: step.text }
    this.log(`list ${screen.state} | ${screen.elements.map(e => `${e.id}:${e.role}:${e.label}:${e.tour}`).join(' | ')}`)
    this.log(
      `step ${tour.shown} route=${screen.route} title=${screen.title} elements=${screen.elements.length} read=${read.ms}ms ` +
      `model=${step.metrics?.modelMs}ms target=${tour.last.target} wait=${step.waitFor} done=${step.done} :: ${step.text}`
    )
    if (!step.done && target && bringIntoView(target)) {
      await sleep(450)
      if (stale()) return
    }
    if (step.done) {
      this.set({ status: 'done', text: step.text, number: tour.shown, rect: null, explains: true })
    } else {
      this.waitFor = step.waitFor
      this.target = target
      this.field = target && fieldState(target)
      const rect = target && rectOf(target.fiber)
      this.set({ status: 'step', text: step.text, number: tour.shown, rect, explains: !target })
      this.log(`show ${tour.shown} ${rect ? `rect=${[rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',')}` : 'norect'}`)
      this.follower = setInterval(this.follow, FOLLOW)
      this.timeout = setTimeout(() => {
        this.clear()
        this.set({ ...this.view, status: 'timeout', rect: null, text: this.deps.labels().timeout })
      }, STEP_TIMEOUT)
    }
    this.emit('tour:step', {
      tourId: tour.id, step, number: tour.shown, screenMs: read.ms, elements: screen.elements.length, mode: tour.mode, previous
    })
  }

  // Keeps the light on the control while the page moves, notices typing, and reads again when the control is gone.
  private follow = () => {
    if (!this.target || this.view.status !== 'step') return
    const r = rectOf(this.target.fiber)
    if (!r) {
      const again = findAgain(this.read(), this.target)
      if (again) this.target = again
      else if (!this.lostAt) this.lostAt = Date.now()
      else if (Date.now() - this.lostAt > REDRAW) void this.next('offtrack')
      return
    }
    this.lostAt = 0
    const field = fieldState(this.target)
    if (field !== this.field) {
      this.field = field
      clearTimeout(this.typing)
      this.typing = setTimeout(() => void this.next('done'), TYPING_DONE)
    }
    if (!this.view.rect || far(this.view.rect, r)) this.set({ ...this.view, rect: r })
  }

  // ---------- helpers ----------

  private read(): ScreenRead {
    return readScreen(this.deps.root(), this.deps.route(), {
      ignore: this.deps.settings().ignore, requirements: [...this.requirements.values()].flat()
    })
  }

  private modeOf(read: ScreenRead): 'tagged' | 'untagged' {
    const { mode = 'auto' } = this.deps.settings()
    return mode === 'auto' ? (read.screen.elements.some(e => e.tour) ? 'tagged' : 'untagged') : mode
  }

  /** The page without what is selected or filled in on it. */
  private page() {
    const { screen } = this.read()
    return { route: screen.route, body: screen.elements.map(e => `${e.tour ?? ''}|${bare(e.label)}`) }
  }

  private signature(): string {
    const { screen, map } = this.read()
    const at = [...map.values()].map(t => {
      const r = rectOf(t.fiber)
      return r ? `${Math.round(r.x)},${Math.round(r.y)}` : ''
    })
    return JSON.stringify([screen.route, screen.state, screen.elements.map(e => e.label), at])
  }

  private clear(): void {
    clearTimeout(this.timeout)
    clearTimeout(this.typing)
    clearInterval(this.follower)
    this.target = null
    this.field = null
    this.lostAt = 0
  }

  private set(view: TourView): void {
    this.view = view
    this.watchers.forEach(w => w())
  }

  private emit<E extends keyof KlavozEvents>(event: E, payload: KlavozEvents[E]): void {
    this.handlers.get(event)?.forEach(fn => {
      try { (fn as (p: KlavozEvents[E]) => void)(payload) } catch (err) { console.error('Klavoz event handler failed', err) }
    })
  }

  private log(line: string): void {
    if (this.deps.settings().debug) console.log(`[klavoz] ${line}`)
  }
}
