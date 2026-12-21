import type { ChatRequest, HandoffRequest, ServerConfig, TourMode } from '@klavoz/protocol'
import { showAnnouncement } from './announce.js'
import { startAssist } from './assist.js'
import { Api, createChatClient } from './http.js'
import { labelsEn } from './labels.js'
import { mountLauncher } from './launcher.js'
import { routeOf } from './screen.js'
import { TourEngine } from './tour.js'
import { h, icon } from './ui.js'
import type { Klavoz, KlavozEvents, KlavozOptions, Labels } from './types.js'

/** Creates a Klavoz instance. Nothing is drawn until a tour starts or a launcher is mounted. */
export function createKlavoz(options: KlavozOptions): Klavoz {
  if (!options?.server) throw new Error('Klavoz: options.server is required')
  const fetcher = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const api = new Api(options.server, options.key, fetcher)
  const labels: Labels = { ...labelsEn, ...options.labels }
  let mode: TourMode = options.mode ?? 'auto'
  let userData = options.userData
  const requirements = new Map<string, string[]>()
  const handlers = new Map<keyof KlavozEvents, Set<(payload: never) => void>>()
  const cleanups = new Set<() => void>()
  let config: Promise<ServerConfig> | null = null
  let destroyed = false
  // Writing to support: the app handles it, or the server says it passes it on.
  let handoffOn = !!options.handoff?.onRequest

  const emit = <E extends keyof KlavozEvents>(event: E, payload: KlavozEvents[E]) => {
    handlers.get(event)?.forEach(fn => {
      try { (fn as (p: KlavozEvents[E]) => void)(payload) } catch (err) { console.error('Klavoz event handler failed', err) }
    })
  }

  const tours = new TourEngine({
    api,
    labels,
    theme: options.theme,
    debug: options.debug,
    mode: () => mode,
    ignore: options.ignore,
    requirements: () => [...requirements.values()].flat(),
    userData: () => userData,
    locale: options.locale,
    version: options.appVersion,
    mask: options.mask,
    handoff: { enabled: () => handoffOn, send: request => sendHandoff(request) },
    emit
  })

  async function sendHandoff(request: HandoffRequest): Promise<void> {
    const full: HandoffRequest = { ...request, ...(options.handoff?.user ? { user: options.handoff.user } : {}) }
    if (options.handoff?.onRequest) await options.handoff.onRequest(full)
    else await api.post('/handoff', full)
    emit('handoff:sent', full)
  }

  const startTour = async (input: { goal: string; model?: string; hint?: string; act?: boolean }) => {
    if (destroyed) return
    if (!handoffOn) klavoz.getConfig().then(c => { handoffOn = handoffOn || !!c.features?.handoff }, () => undefined)
    await tours.start(input?.goal ?? '', input?.model, input?.hint, input?.act === true)
  }

  // The chat request gets the page, user data and locale unless it names its own.
  const fill = (request: ChatRequest): ChatRequest => ({
    ...request,
    ...(options.mask ? { messages: request.messages.map(m => m.role === 'user' ? { ...m, content: options.mask!(m.content) } : m) } : {}),
    page: request.page ?? { route: routeOf(), title: document.title.slice(0, 120) },
    userData: request.userData ?? userData,
    locale: request.locale ?? options.locale
  })
  const chat = createChatClient(api, fill, (goal) => {
    if (options.autoTourFromChat !== false) void startTour({ goal })
  })

  const track = (unmount: () => void) => {
    let done = false
    const once = () => { if (done) return; done = true; cleanups.delete(once); unmount() }
    cleanups.add(once)
    return once
  }

  const klavoz: Klavoz = {
    startTour,
    announce(announcement) {
      if (destroyed) return
      track(showAnnouncement(announcement, { labels, theme: options.theme, startTour: (goal, hint) => void startTour({ goal, hint }) }))
    },
    preview: goal => tours.request(goal ?? ''),
    async requestHandoff(input) {
      await sendHandoff(tours.handoffRequest(input?.note, input?.goal))
    },
    async playSteps(options) {
      if (!destroyed) await tours.play(options)
    },
    stopTour: () => tours.finish('closed'),
    get tourActive() { return tours.active },
    goalReached: () => tours.goalReached(),
    report: fact => tours.report(fact),
    setRequirements(key, list) {
      if (list?.length) requirements.set(key, [...list])
      else requirements.delete(key)
    },
    setUserData(data) { userData = data },
    setMode(next) { mode = next },
    get mode() { return mode },
    get labels() { return labels },
    getConfig() {
      if (!config) {
        config = api.get<ServerConfig>('/config')
        // A failed read is not cached: the next call asks again.
        config.catch(() => { config = null })
      }
      return config
    },
    chat,
    on(event, handler) {
      let set = handlers.get(event)
      if (!set) handlers.set(event, set = new Set())
      set.add(handler as (payload: never) => void)
      return () => { set.delete(handler as (payload: never) => void) }
    },
    mountShowMe(container, getGoal, opts = {}) {
      // A shadow root keeps the button's look out of the host chat's CSS.
      const host = h('span', { 'data-klavoz-ui': 'show-me', style: { display: 'inline-flex' } })
      const root = host.attachShadow({ mode: 'open' })
      const text = opts.label ?? labels.showMe
      const button = h('button', { type: 'button', class: 'show-me', title: text, 'aria-label': text }, icon('tour', 16), h('span', null, text))
      button.addEventListener('click', () => {
        const goal = (getGoal() ?? '').trim()
        if (goal) void startTour({ goal })
      })
      const style = h('style', null, `:host { all: initial; } .show-me { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px;
        border: 1px solid ${options.theme?.accent ?? '#3D45AA'}; border-radius: 8px; background: transparent;
        color: ${options.theme?.accent ?? '#3D45AA'}; font: 500 13px ${options.theme?.font ?? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'}; cursor: pointer; }
        .show-me:hover { background: ${options.theme?.accent ?? '#3D45AA'}; color: #fff; }`)
      root.append(style, button)
      container.appendChild(host)
      return track(() => host.remove())
    },
    mountLauncher(opts) {
      const unmount = mountLauncher({ chat, labels, theme: options.theme, startTour: goal => void startTour({ goal }), tourActive: () => tours.active }, opts)
      return track(unmount)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      tours.destroy()
      ;[...cleanups].forEach(fn => fn())
      handlers.clear()
    }
  }
  if (options.assist) {
    track(startAssist(options.assist === true ? {} : options.assist, {
      labels, theme: options.theme, tourActive: () => tours.active,
      startTour: goal => void startTour({ goal }), emit: info => emit('assist:stuck', info)
    }))
  }
  return klavoz
}

