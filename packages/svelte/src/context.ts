import { getContext, hasContext, onDestroy, setContext } from 'svelte'
import { readable, type Readable } from 'svelte/store'
import { createKlavoz, showMeTool, type Klavoz, type KlavozOptions, type KlavozTheme, type ServerConfig, type ShowMeInput } from 'klavoz'

export interface KlavozContext {
  klavoz: Klavoz
  /** A tour is running now. */
  tourActive: Readable<boolean>
  /** GET /v1/config, null until it arrives (or when the server cannot be reached). */
  config: Readable<ServerConfig | null>
  theme?: KlavozTheme
}

/** Options for a new instance, or an instance made elsewhere (then it is not destroyed here). */
export type KlavozSetup =
  | (KlavozOptions & { instance?: undefined })
  | (Partial<KlavozOptions> & { instance: Klavoz })

const KEY = Symbol('klavoz')

/**
 * Creates the context without a component: a Klavoz instance (or the `instance` given) with stores of its state.
 * destroy() stops the stores and destroys the instance it created.
 */
export function createKlavozContext(setup: KlavozSetup): KlavozContext & { destroy(): void } {
  const { instance, ...options } = setup
  const klavoz = instance ?? createKlavoz(options as KlavozOptions)
  const tourActive = readable(klavoz.tourActive, set => {
    set(klavoz.tourActive)
    const offs = [klavoz.on('tour:start', () => set(true)), klavoz.on('tour:end', () => set(false))]
    return () => offs.forEach(off => off())
  })
  const config = readable<ServerConfig | null>(null, set => {
    let live = true
    klavoz.getConfig().then(c => { if (live) set(c) }, () => { /* the chat works without it */ })
    return () => { live = false }
  })
  return { klavoz, tourActive, config, theme: options.theme, destroy() { if (!instance) klavoz.destroy() } }
}

/**
 * Call during a component's init (the root layout, say): creates the context for the component and its children,
 * and destroys the instance it created with the component.
 */
export function setKlavoz(setup: KlavozSetup): KlavozContext {
  const context = createKlavozContext(setup)
  setContext(KEY, context)
  onDestroy(() => context.destroy())
  return context
}

/** The context of the nearest setKlavoz or KlavozProvider: the instance, whether a tour runs, and the server config. */
export function getKlavoz(): KlavozContext {
  if (!hasContext(KEY)) throw new Error('getKlavoz needs setKlavoz or <KlavozProvider> above it')
  return getContext<KlavozContext>(KEY)
}

/** The context key, to give a context to mount() in tests: mount(C, { context: new Map([[klavozContextKey, ctx]]) }). */
export const klavozContextKey: symbol = KEY

/**
 * For apps whose own model calls tools: give `tool` (.openai, .anthropic or .mcp) to the model, and pass the tool
 * call's input to `handle` to start the tour. Call during a component's init.
 */
export function getShowMeTool() {
  const { klavoz } = getKlavoz()
  const handle = (input: ShowMeInput | string) => {
    const goal = (typeof input === 'string' ? input : input?.goal ?? '').trim()
    if (!goal) return Promise.resolve()
    return klavoz.startTour({ goal })
  }
  return { tool: showMeTool, handle }
}
