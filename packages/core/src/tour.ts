/**
 * The tour loop: started with a goal, it asks the server for one step at a time from the screen as it is now, points
 * at that step's element and waits for the user to do it (a click, typing, a new page). Any other move makes it read
 * the screen again, so the tour follows the user instead of a script. It only shows, unless the user asked it to do the
 * steps for them (act): then it clicks, but never types and never does a step that deletes, pays or sends.
 */
import {
  MAX_STEPS, type HandoffRequest, type Screen, type StepHistory, type TourEndOutcome, type TourFinishRequest, type TourMode, type TourNextRequest,
  type TourStep, type WaitFor
} from '@klavoz/protocol'
import type { Api } from './http.js'
import { format } from './labels.js'
import { readScreen, routeOf, type ScreenRead } from './screen.js'
import { watchRoute } from './route.js'
import { createLayer, h, icon, isOwnUi, type Layer } from './ui.js'
import type { KlavozEvents, KlavozTheme, Labels, PlayOptions } from './types.js'

export const STEP_TIMEOUT = 90_000
export const SETTLE = 600
export const TYPING_DONE = 1500
/** How long a step waits for its element when the page takes it away: a redraw puts an equal one back. */
export const REDRAW = 1000
/** How long a played step waits for its element (a page or panel still loading). */
export const FIND_TIMEOUT = 4000
/** How many explanations in a row about an unchanged screen; the last one ends the tour. */
export const MAX_TALK = 3
/** How long a step done for the user stays on the screen before it is done, so it can be followed. */
export const ACT_DELAY = 1100
/** Steps never done for the user: they delete, pay or send something. */
export const RISKY = /\b(delete|remove|erase|destroy|discard|pay|purchase|buy|checkout|order|send|publish|post|cancel|unsubscribe|transfer|refund|revoke|archive|deactivate|close account)\b|(?<!\p{L})(sil|kald[ıi]r|[öo]de|sat[ıi]n|g[öo]nder|yay[ıi]nla|iptal|aktar|iade|ar[şs]ivle)/iu

/** Whether a step on this element may be done for the user. */
export function mayAct(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.closest('[data-tour-act="never"]')) return false
  if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=""], [contenteditable="true"]')) return false
  const text = [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent, el.getAttribute('data-tour')].filter(Boolean).join(' ')
  return !RISKY.test(text.replace(/[-_]/g, ' '))
}

/** The screen with the app's own masking over every text. */
export function maskScreen(screen: Screen, mask?: (text: string) => string): Screen {
  if (!mask) return screen
  const m = (t: string) => { try { return String(mask(t) ?? '') } catch { return t } }
  return { ...screen, route: m(screen.route), title: m(screen.title), state: m(screen.state), unmet: screen.unmet.map(m), elements: screen.elements.map(e => ({ ...e, label: m(e.label) })) }
}
const BUBBLE_WIDTH = 320
const PAD = 6

type Status = 'idle' | 'loading' | 'step' | 'done' | 'reached' | 'timeout' | 'error'

interface Current {
  id: string
  goal: string
  model?: string
  hint?: string
  mode: 'tagged' | 'untagged'
  steps: StepHistory[]
  /** A recording played as it is, instead of asking the server. */
  script: { options: PlayOptions; index: number } | null
  /** The step shown now, to record with its outcome. */
  last: { target: string | null; text: string } | null
  /** Steps in a row that only explained, and the screen they were about. */
  talk: { view: string; times: number } | null
  shown: number
  goalReached: boolean
  /** What the app said happened during this tour. */
  reports: string[]
  controller: AbortController | null
  /** Do it for me: steps are clicked for the user. */
  act: boolean
}

export interface TourDeps {
  api: Api
  labels: Labels
  theme?: KlavozTheme
  debug?: boolean
  mode: () => TourMode
  ignore?: string
  requirements: () => string[]
  userData: () => Record<string, string[]> | undefined
  locale?: string
  version?: string
  mask?: (text: string) => string
  /** Writing to support, when it is set up. */
  handoff?: { enabled(): boolean; send(request: HandoffRequest): Promise<void> }
  emit<E extends keyof KlavozEvents>(event: E, payload: KlavozEvents[E]): void
  /** Overrides for tests. */
  settleMs?: number
  findMs?: number
  actMs?: number
}

export const newId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Scrolls as little as needed; an element from outside the window goes to its middle, clear of fixed headers. */
function bringIntoView(el: Element): void {
  const r = el.getBoundingClientRect()
  el.scrollIntoView?.({ block: r.top < 0 || r.bottom > window.innerHeight ? 'center' : 'nearest', inline: 'nearest' })
}

export class TourEngine {
  private tour: Current | null = null
  private status: Status = 'idle'
  private step: (TourStep & { number: number; screenMs: number; elements: number }) | null = null
  private error = ''
  private el: Element | null = null
  /** Finds the step's element again after the page drew it anew. */
  private refind: (() => Element | null) | null = null
  private lost: { since: number; tried: number } | null = null
  private pending = false
  private layer: Layer | null = null
  private spot: HTMLDivElement | null = null
  private bubble: HTMLDivElement | null = null
  private disarm: (() => void) | null = null
  private stopRoute: (() => void) | null = null
  private frame = 0
  private rect: { top: number; left: number; width: number; height: number } | null = null
  /** The support form over the bubble, and how sending it went. */
  private help: { state: 'form' | 'sending' | 'sent' | 'failed'; note: string } | null = null
  private actTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: TourDeps) {}

  get active(): boolean {
    return !!this.tour
  }

  async start(goal: string, model?: string, hint?: string, act = false): Promise<void> {
    const text = goal.trim()
    if (text) await this.begin(text, { model, hint: hint?.trim() || undefined, act })
  }

  /** The request the next step would send from the screen as it is now. */
  request(goal: string): TourNextRequest {
    const current = this.tour
    const read = readScreen(this.deps.mode(), { ignore: this.deps.ignore, requirements: this.deps.requirements() })
    return this.build(current ?? { id: 'preview', goal, steps: [], reports: [] } as unknown as Current, read)
  }

  private build(current: Current, read: ScreenRead): TourNextRequest {
    const screen = maskScreen(read.screen, this.deps.mask)
    if (current.reports.length) screen.state = [`done during this tour: ${current.reports.slice(-5).join(', ')}`, screen.state].filter(Boolean).join('; ')
    return {
      tourId: current.id,
      goal: this.masked(current.goal),
      mode: read.mode,
      screen,
      steps: current.steps,
      userData: this.deps.userData(),
      model: current.model,
      screenMs: read.ms,
      locale: this.deps.locale,
      hint: current.hint,
      version: this.deps.version
    }
  }

  private masked(text: string): string {
    return maskScreen({ route: '', title: text, state: '', unmet: [], elements: [] }, this.deps.mask).title
  }

  /** What support gets: the goal, the page and the steps so far. */
  handoffRequest(note?: string, goal?: string): HandoffRequest {
    const current = this.tour
    return {
      goal: goal ?? current?.goal ?? '',
      route: routeOf(),
      steps: current ? [...current.steps, ...(current.last ? [{ ...current.last, outcome: null }] : [])] : [],
      outcome: 'open',
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(current ? { tourId: current.id } : {}),
      ...(this.deps.version ? { version: this.deps.version } : {})
    }
  }

  /** Shows the steps of a recording in order; the user still does each one. */
  async play(options: PlayOptions): Promise<void> {
    if (options.steps.length) await this.begin(options.title, { script: { options, index: Math.max(0, options.from ?? 0) } })
  }

  private async begin(text: string, with_: Partial<Current>): Promise<void> {
    if (this.tour) this.finish('restarted')
    const current: Current = { id: newId(), goal: text, mode: 'tagged', steps: [], script: null, last: null, talk: null, shown: 0, goalReached: false, reports: [], controller: null, act: false, ...with_ }
    this.help = null
    this.tour = current
    this.mount()
    document.addEventListener('keydown', this.onKey, true)
    this.stopRoute = watchRoute(this.onRoute)
    this.deps.emit('tour:start', { tourId: current.id, goal: text })
    await this.next(null)
  }

  /** Ends the tour and tells the server how it ended. */
  finish(outcome: TourEndOutcome): void {
    const current = this.tour
    if (!current) return
    // Closing after the app reported the goal still counts as reaching it.
    const final: TourEndOutcome = current.goalReached && outcome === 'closed' ? 'goal' : outcome
    current.controller?.abort()
    if (!current.script) {
      const request: TourFinishRequest = {
        tourId: current.id, mode: current.mode, outcome: final, goalReached: current.goalReached, steps: current.shown,
        goal: this.masked(current.goal),
        route: this.masked(routeOf()),
        ...(!current.goalReached && this.step?.text ? { lastStep: this.step.text } : {})
      }
      this.deps.api.post('/tour/finish', request).catch(() => { /* stats only */ })
    }
    this.tour = null
    this.pending = false
    this.clearStep()
    this.status = 'idle'
    this.step = null
    document.removeEventListener('keydown', this.onKey, true)
    this.stopRoute?.()
    this.stopRoute = null
    this.unmount()
    this.deps.emit('tour:end', { tourId: current.id, outcome: final, goalReached: current.goalReached, steps: current.shown })
  }

  /** The app reached the goal: the tour shows it and ends on Finish. */
  goalReached(): void {
    const current = this.tour
    if (!current) return
    current.goalReached = true
    current.controller?.abort()
    this.pending = false
    this.clearStep()
    this.status = 'reached'
    this.render()
  }

  /** Something happened that may or may not be the goal: the next step is written knowing it. */
  report(fact: string): void {
    const text = fact.trim()
    const current = this.tour
    if (!text || !current) return
    if (!current.reports.includes(text)) current.reports.push(text)
    // The step shown was written before it happened.
    if (this.status === 'step') void this.next('done')
    else if (this.status === 'done') current.goalReached = true
    else if (this.status === 'loading' && current.controller) {
      // A step is being written without knowing it (a save answers after the click): it is asked again.
      current.controller.abort()
      current.controller = null
      this.pending = false
      void this.next(null)
    }
  }

  destroy(): void {
    if (this.tour) this.finish('closed')
    this.unmount()
  }

  // Asks for the next step; outcome says what the user did with the one shown.
  // jumpTo: the user did a later step of a recording, which goes on there.
  private async next(outcome: StepHistory['outcome'], jumpTo?: number): Promise<void> {
    const current = this.tour
    if (!current || this.pending || this.status === 'reached') return
    this.pending = true

    if (outcome && current.last) current.steps.push({ target: current.last.target, text: current.last.text, outcome })
    current.last = null
    const script = current.script
    if (script) {
      const index = jumpTo ?? (outcome === 'done' || outcome === 'skipped' ? script.index + 1 : script.index)
      if (index !== script.index) {
        script.index = index
        script.options.onProgress?.(index)
      }
    }
    this.clearStep()
    this.status = 'loading'
    this.error = ''
    this.render()

    if (!script && current.shown >= MAX_STEPS) {
      this.pending = false
      this.finish('limit')
      return
    }

    // Lets the page settle after the user's move (a new page, an opened panel).
    await sleep(outcome ? (this.deps.settleMs ?? SETTLE) : 0)
    if (this.tour !== current || this.status !== 'loading') { if (this.tour === current) this.pending = false; return }

    if (script) {
      await this.showRecorded(current, script, outcome)
      return
    }

    const read = readScreen(this.deps.mode(), { ignore: this.deps.ignore, requirements: this.deps.requirements() })
    current.mode = read.mode
    const request = this.build(current, read)
    const controller = new AbortController()
    current.controller = controller

    try {
      let step = await this.deps.api.post<TourStep>('/tour/next', request, controller.signal)
      if (this.tour !== current || this.status !== 'loading' || controller.signal.aborted) return
      // The same screen explained again and again: the model has nothing left to show, so the tour ends here.
      const view = JSON.stringify([read.screen.route, read.screen.state, read.screen.elements.map(e => e.label)])
      current.talk = step.target || step.done ? null : { view, times: current.talk?.view === view ? current.talk.times + 1 : 1 }
      if (current.talk && current.talk.times >= MAX_TALK) step = { ...step, done: true }
      const target = step.target ? read.screen.elements.find(e => e.id === step.target) : undefined
      const el = step.target ? read.map.get(step.target) ?? null : null
      current.shown += 1
      // Ids are only valid for one read: the history names the element by its label (or tour name).
      current.last = { target: target ? (target.label || target.tour || null) : null, text: step.text }
      this.el = el
      this.refind = el && step.target ? this.finder(read, step.target) : null
      this.step = { ...step, number: current.shown, screenMs: read.ms, elements: read.screen.elements.length }
      this.status = step.done ? 'done' : 'step'
      // The app confirmed an action and the model says that was the goal.
      if (step.done && current.reports.length) current.goalReached = true
      if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
        try { bringIntoView(el) } catch { /* old engines */ }
      }
      this.render()
      if (this.status === 'step') {
        this.arm(step.waitFor)
        this.actOn(current)
      }
      this.deps.emit('tour:step', { tourId: current.id, step, number: current.shown, screenMs: read.ms, elements: read.screen.elements.length, mode: read.mode, previous: outcome })
    } catch (err) {
      if (this.tour !== current || controller.signal.aborted) return
      this.error = err instanceof Error && err.message ? err.message : this.deps.labels.error
      this.status = 'error'
      this.render()
      this.deps.emit('tour:error', { tourId: current.id, message: this.error })
    } finally {
      // A call that was replaced leaves the state to the one that replaced it.
      if (current.controller === controller) {
        current.controller = null
        if (this.tour === current) this.pending = false
      }
    }
  }

  // The next step of a recording, once its element is on the page.
  private async showRecorded(current: Current, script: NonNullable<Current['script']>, previous: StepHistory['outcome']): Promise<void> {
    const { options, index } = script
    const planned = options.steps[index]
    const started = performance.now()
    let el = planned?.find() ?? null
    while (planned && !el && performance.now() - started < (this.deps.findMs ?? FIND_TIMEOUT)) {
      await sleep(100)
      if (this.tour !== current) return
      el = planned.find()
    }
    this.pending = false
    const metrics = { modelMs: 0, inputTokens: null, outputTokens: null, cost: null, model: 'recording', inventedTarget: false }
    const L = this.deps.labels
    const step: TourStep = !planned
      ? { target: null, text: L.playDone, waitFor: 'none', done: true, metrics }
      : el
        ? { target: planned.label ?? planned.text, text: planned.text, waitFor: planned.waitFor, done: false, metrics }
        : { target: null, text: format(L.playMissing, { step: planned.text }), waitFor: 'none', done: false, metrics }
    const screenMs = Math.round(performance.now() - started)
    current.shown = index + 1
    current.last = { target: planned?.label ?? null, text: step.text }
    this.el = el
    this.refind = planned ? () => planned.find() : null
    this.step = { ...step, number: current.shown, screenMs, elements: el ? 1 : 0 }
    this.status = step.done ? 'done' : 'step'
    try { if (el) bringIntoView(el) } catch { /* old engines */ }
    this.render()
    if (this.status === 'step') this.arm(step.waitFor)
    this.deps.emit('tour:step', { tourId: current.id, step, number: current.shown, screenMs, elements: el ? 1 : 0, mode: 'recorded', previous })
  }

  // The later recorded step this click does, if any: people skip steps that are already done.
  private laterStep(target: EventTarget | null): number | undefined {
    const script = this.tour?.script
    if (!script || !(target instanceof Node)) return undefined
    for (let i = script.index + 1; i < script.options.steps.length; i++) {
      const s = script.options.steps[i]
      const el = s.find()
      // A clicked field still has to be filled in: that step is shown, not passed.
      if (el && (el === target || el.contains(target))) return s.waitFor === 'input' ? i : i + 1
    }
    return undefined
  }

  // Waits for the user to do the step, or for anything else they do.
  private arm(waitFor: WaitFor): void {
    const el = this.el
    let typing: ReturnType<typeof setTimeout> | undefined
    const hit = (target: EventTarget | null) => {
      const now = this.el
      return !!now && target instanceof Node && (now === target || now.contains(target))
    }

    // A select (or a checkbox, radio) is done when its value changes, not when it is clicked open.
    const picks = !!el && el.matches('select, [role=combobox], [role=listbox], input[type=checkbox], input[type=radio]')

    const onClick = (event: MouseEvent) => {
      if (isOwnUi(event)) return
      const onTarget = hit(event.target)
      if ((waitFor === 'input' || picks) && onTarget) return
      void this.next(onTarget ? 'done' : 'offtrack', onTarget ? undefined : this.laterStep(event.target))
    }
    const onInput = (event: Event) => {
      if (!hit(event.target)) return
      clearTimeout(typing)
      if (picks) { void this.next('done'); return }
      typing = setTimeout(() => void this.next('done'), TYPING_DONE)
    }
    const onChange = (event: Event) => {
      if (picks && hit(event.target)) { clearTimeout(typing); void this.next('done') }
    }
    const timer = setTimeout(() => {
      this.clearStep()
      this.status = 'timeout'
      this.render()
    }, STEP_TIMEOUT)

    document.addEventListener('click', onClick, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('change', onChange, true)
    this.follow()

    this.disarm = () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('change', onChange, true)
      clearTimeout(timer)
      clearTimeout(typing)
    }
  }

  // Do it for me: the step is done after a moment, so the user sees where it went. Typing and risky steps stay theirs.
  private actOn(current: Current): void {
    clearTimeout(this.actTimer)
    if (!current.act || this.help) return
    const step = this.step
    const el = this.el
    if (!step) return
    if (step.waitFor === 'none') {
      this.actTimer = setTimeout(() => { if (this.tour === current && this.status === 'step' && current.act) void this.next('done') }, (this.deps.actMs ?? ACT_DELAY) * 2)
      return
    }
    if (step.waitFor === 'input' || !mayAct(el)) return
    this.actTimer = setTimeout(() => {
      if (this.tour !== current || this.status !== 'step' || !current.act || this.el !== el || !el?.isConnected) return
      ;(el as HTMLElement).click()
    }, this.deps.actMs ?? ACT_DELAY)
  }

  private clearStep(): void {
    clearTimeout(this.actTimer)
    this.disarm?.()
    this.disarm = null
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.el = null
    this.refind = null
    this.lost = null
    this.rect = null
  }

  // A new page: the step that expected it is done; any other step is read again from the new screen.
  private onRoute = () => {
    if (this.status !== 'step' || !this.step) return
    const w = this.step.waitFor
    void this.next(w === 'route' || w === 'click' ? 'done' : 'offtrack')
  }

  private onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.tour) this.finish('closed')
  }

  // The same element in a later read: its tour name and role, else its label, and its place among equal ones.
  private finder(read: ScreenRead, id: string): () => Element | null {
    const alike = (r: ScreenRead, e: ScreenRead['screen']['elements'][number]) =>
      r.screen.elements.filter(x => x.role === e.role && x.tour === e.tour && (e.tour || x.label === e.label))
    const wanted = read.screen.elements.find(e => e.id === id)!
    const place = alike(read, wanted).indexOf(wanted)
    return () => {
      const again = readScreen(read.mode, { ignore: this.deps.ignore })
      const same = alike(again, wanted)
      const found = same.length > 1 ? (same[place]?.label === wanted.label ? same[place] : same.find(x => x.label === wanted.label)) : same[0]
      return found ? again.map.get(found.id) ?? null : null
    }
  }

  // Follows the element as the page moves; a step whose element is gone reads the screen again.
  private follow = () => {
    if (this.status !== 'step') return
    const el = this.el
    if (el) {
      if (!el.isConnected) {
        // Asking the model on every redraw would send a request a second on a page that keeps refreshing.
        const now = performance.now()
        this.lost ??= { since: now, tried: 0 }
        if (now - this.lost.tried > 100) {
          this.lost.tried = now
          const again = this.refind?.()
          if (again?.isConnected) { this.el = again; this.lost = null; this.rect = null }
          else if (now - this.lost.since > REDRAW) { void this.next('offtrack'); return }
        }
        this.frame = requestAnimationFrame(this.follow)
        return
      }
      const r = el.getBoundingClientRect()
      const prev = this.rect
      if (!prev || prev.top !== r.top || prev.left !== r.left || prev.width !== r.width || prev.height !== r.height) {
        this.rect = { top: r.top, left: r.left, width: r.width, height: r.height }
        this.place()
      }
    }
    this.frame = requestAnimationFrame(this.follow)
  }

  // ---------- drawing ----------

  private mount(): void {
    if (this.layer) return
    this.layer = createLayer('tour', TOUR_CSS, this.deps.theme, true)
    this.spot = h('div', { class: 'spot', hidden: true })
    this.bubble = h('div', { class: 'bubble', role: 'dialog', 'aria-live': 'polite', 'aria-label': this.deps.labels.tourTitle })
    this.layer.root.append(this.spot, this.bubble)
  }

  private unmount(): void {
    this.layer?.remove()
    this.layer = null
    this.spot = null
    this.bubble = null
  }

  private render(): void {
    const bubble = this.bubble
    if (!bubble) return
    const L = this.deps.labels
    const s = this.status
    const step = this.step
    const button = (text: string, onClick: () => void, primary = false) =>
      h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', onclick: onClick }, text)

    const title = s === 'loading' ? L.reading : format(L.step, { n: step?.number ?? 1 })
    const canHelp = !!this.deps.handoff?.enabled() && !this.tour?.script
    const head = h('header', { class: 'head' },
      icon('tour', 16),
      h('span', { class: 'title' }, this.help ? L.handoff : title),
      canHelp && !this.help ? h('button', { type: 'button', class: 'icon', title: L.handoff, 'aria-label': L.handoff, onclick: () => this.openHelp() }, icon('help', 16)) : null,
      h('button', { type: 'button', class: 'icon', title: L.close, 'aria-label': L.close, onclick: () => this.finish('closed') }, icon('close', 16)))

    if (this.help) {
      bubble.replaceChildren(head, ...this.helpView())
      bubble.setAttribute('data-status', `help-${this.help.state}`)
      this.place()
      return
    }

    let body: Node
    if (s === 'loading') body = h('p', { class: 'text muted' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), L.thinking)
    else if (s === 'step' || s === 'done') body = h('p', { class: 'text' }, step?.text ?? '')
    else if (s === 'reached') body = h('p', { class: 'text' }, L.goalReached)
    else if (s === 'timeout') body = h('p', { class: 'text' }, L.timeout)
    else body = h('p', { class: 'text error', role: 'alert' }, this.error || L.error)

    const actions: Node[] = []
    if (s === 'step') actions.push(step?.waitFor === 'none' ? button(L.next, () => void this.next('done'), true) : button(L.skip, () => void this.next('skipped')))
    if (s === 'timeout') actions.push(button(L.retry, () => void this.next('timeout'), true))
    if (s === 'error') actions.push(button(L.retry, () => void this.next(null), true))
    if (s === 'done') actions.push(button(L.finish, () => this.finish('done'), true))
    if (s === 'reached') actions.push(button(L.finish, () => this.finish('goal'), true))
    // Where a tour stops short, writing to a person is offered right there.
    if (canHelp && (s === 'error' || s === 'timeout')) actions.unshift(button(L.handoff, () => this.openHelp()))
    const acting = !!this.tour?.act && s === 'step'
    if (acting) actions.unshift(button(L.pause, () => { if (this.tour) this.tour.act = false; clearTimeout(this.actTimer); this.render() }))
    const foot = actions.length ? h('footer', { class: 'foot' }, h('span', { class: 'spacer' }), ...actions) : null
    const actNote = acting
      ? h('p', { class: 'text muted small' }, step?.waitFor === 'input' || (step?.waitFor !== 'none' && !mayAct(this.el)) ? L.yourTurn : L.acting)
      : null

    let metrics: Node | null = null
    if (this.deps.debug && step && s !== 'loading') {
      const m = step.metrics
      const tokens = (m?.inputTokens ?? 0) + (m?.outputTokens ?? 0)
      const line = `${step.screenMs} + ${m?.modelMs ?? 0} ms · ${tokens} tok${m?.cost != null ? ` · $${Number(m.cost).toFixed(4)}` : ''} · ${step.elements} el. · ${this.tour?.mode ?? ''}${m?.replayed ? ' · replayed' : ''}${m?.inventedTarget ? ' · invalid target' : ''}`
      metrics = h('p', { class: 'metrics', title: m?.model ?? '' }, line)
    }

    bubble.replaceChildren(head, body, ...(actNote ? [actNote] : []), ...(foot ? [foot] : []), ...(metrics ? [metrics] : []))
    bubble.setAttribute('data-status', s)
    this.place()
    // Moves focus to the primary action when there is nothing to do on the page itself.
    if (s === 'done' || s === 'reached' || s === 'error' || s === 'timeout') (bubble.querySelector('.primary') as HTMLElement | null)?.focus?.({ preventScroll: true })
  }

  private openHelp(): void {
    clearTimeout(this.actTimer)
    this.help = { state: 'form', note: '' }
    this.render()
    ;(this.bubble?.querySelector('textarea') as HTMLTextAreaElement | null)?.focus?.()
  }

  private closeHelp(): void {
    this.help = null
    this.render()
    if (this.tour && this.status === 'step') this.actOn(this.tour)
  }

  private helpView(): Node[] {
    const L = this.deps.labels
    const help = this.help!
    if (help.state === 'sent') {
      return [h('p', { class: 'text', role: 'status' }, L.handoffSent), h('footer', { class: 'foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn primary', onclick: () => this.finish('closed') }, L.finish))]
    }
    const area = h('textarea', { class: 'note', rows: '3', placeholder: L.handoffPlaceholder, 'aria-label': L.handoffPlaceholder, value: help.note,
      oninput: (e: Event) => { help.note = (e.target as HTMLTextAreaElement).value } })
    const send = async () => {
      help.state = 'sending'
      this.render()
      try {
        await this.deps.handoff!.send(this.handoffRequest(help.note))
        if (this.help === help) help.state = 'sent'
      } catch {
        if (this.help === help) help.state = 'failed'
      }
      if (this.help === help) this.render()
    }
    return [
      area,
      ...(help.state === 'failed' ? [h('p', { class: 'text error', role: 'alert' }, L.handoffFailed)] : []),
      h('footer', { class: 'foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => this.closeHelp() }, L.back),
        h('button', { type: 'button', class: 'btn primary', disabled: help.state === 'sending', onclick: () => void send() }, L.handoffSend))
    ]
  }

  // Places the spotlight on the element and the bubble next to it.
  private place(): void {
    const { spot, bubble } = this
    if (!spot || !bubble) return
    const rect = this.status === 'step' && !this.help ? this.rect : null
    if (rect && (rect.width > 0 || rect.height > 0)) {
      spot.hidden = false
      Object.assign(spot.style, { top: `${rect.top - PAD}px`, left: `${rect.left - PAD}px`, width: `${rect.width + PAD * 2}px`, height: `${rect.height + PAD * 2}px` })
    } else {
      spot.hidden = true
    }
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(BUBBLE_WIDTH, vw - 32)
    const height = bubble.offsetHeight || 160
    let left: number
    let top: number
    if (!rect || spot.hidden) {
      left = vw / 2 - width / 2
      top = vh / 2 - height / 2
    } else {
      const roomRight = vw - (rect.left + rect.width)
      const roomBelow = vh - (rect.top + rect.height)
      // A narrow target at the left edge (a sidebar link): beside it, so the links under it stay in view. Otherwise
      // below or above, so the bubble never sits on a toolbar beside the target.
      if (rect.left + rect.width < 320 && roomRight > width + 24) { left = rect.left + rect.width + 16; top = rect.top - 8 }
      else if (roomBelow > height + 24) { left = rect.left + rect.width / 2 - width / 2; top = rect.top + rect.height + 14 }
      else if (rect.top > height + 24) { left = rect.left + rect.width / 2 - width / 2; top = rect.top - height - 14 }
      else if (roomRight > width + 24) { left = rect.left + rect.width + 16; top = rect.top }
      else { left = rect.left - width - 16; top = rect.top }
    }
    left = Math.min(Math.max(16, left), Math.max(16, vw - width - 16))
    top = Math.min(Math.max(16, top), Math.max(16, vh - height - 16))
    Object.assign(bubble.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` })
  }
}

const TOUR_CSS = `
* { box-sizing: border-box; }
.spot {
  position: fixed;
  border: 2px solid var(--klz-accent);
  border-radius: 10px;
  box-shadow: 0 0 0 9999px rgba(15, 18, 34, 0.45);
  pointer-events: none;
  transition: top .18s ease, left .18s ease, width .18s ease, height .18s ease;
}
.spot[hidden] { display: none; }
.bubble {
  position: fixed;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--klz-border);
  border-radius: var(--klz-radius);
  background: var(--klz-bg);
  color: var(--klz-text);
  font-family: var(--klz-font);
  font-size: 14px;
  line-height: 1.45;
  box-shadow: 0 18px 40px rgba(15, 18, 34, 0.22), 0 2px 6px rgba(15, 18, 34, 0.08);
  pointer-events: auto;
  transition: top .18s ease, left .18s ease;
  animation: klz-in .18s ease;
}
@keyframes klz-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.head { display: flex; align-items: center; gap: 6px; color: var(--klz-accent); font-size: 12px; font-weight: 600; letter-spacing: .01em; }
.title { flex: 1; }
.icon {
  display: grid; place-items: center; width: 26px; height: 26px; padding: 0;
  border: 0; border-radius: 50%; background: transparent; color: var(--klz-muted); cursor: pointer;
}
.icon:hover { background: color-mix(in srgb, var(--klz-text) 8%, transparent); color: var(--klz-text); }
.text { display: flex; align-items: center; gap: 8px; margin: 0; }
.muted { color: var(--klz-muted); }
.error { color: #c0392b; }
.foot { display: flex; align-items: center; gap: 6px; }
.spacer { flex: 1; }
.btn {
  height: 30px; padding: 0 12px; border: 1px solid var(--klz-border); border-radius: 8px;
  background: transparent; color: var(--klz-text); font: 500 13px var(--klz-font); cursor: pointer;
}
.btn:hover { background: color-mix(in srgb, var(--klz-text) 6%, transparent); }
.btn.primary { border-color: var(--klz-accent); background: var(--klz-accent); color: var(--klz-on-accent); }
.btn.primary:hover { filter: brightness(1.08); }
.btn:focus-visible, .icon:focus-visible { outline: 2px solid var(--klz-accent); outline-offset: 2px; }
.small { font-size: 12px; }
.note {
  width: 100%; min-height: 64px; resize: vertical; padding: 8px 10px; border: 1px solid var(--klz-border); border-radius: 8px;
  background: transparent; color: var(--klz-text); font: 13px/1.4 var(--klz-font);
}
.note:focus { outline: 2px solid var(--klz-accent); outline-offset: 1px; }
.btn[disabled] { opacity: .6; cursor: default; }
.metrics { margin: 0; color: var(--klz-muted); font: 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.spinner {
  width: 14px; height: 14px; border: 2px solid var(--klz-border); border-top-color: var(--klz-accent);
  border-radius: 50%; animation: klz-spin .8s linear infinite; flex: none;
}
@keyframes klz-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spot, .bubble { transition: none; animation: none; } }
`
