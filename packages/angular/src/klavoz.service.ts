import { DestroyRef, Injectable, InjectionToken, inject, makeEnvironmentProviders, signal, type EnvironmentProviders } from '@angular/core'
import { createKlavoz, showMeTool, type Klavoz, type KlavozOptions, type KlavozTheme, type ServerConfig, type ShowMeInput } from 'klavoz'

/** Options for a new instance, or an instance made elsewhere (then it is not destroyed here). */
export type KlavozSetup =
  | (KlavozOptions & { instance?: undefined })
  | (Partial<KlavozOptions> & { instance: Klavoz })

export const KLAVOZ_SETUP = new InjectionToken<KlavozSetup>('KLAVOZ_SETUP')

/** The Klavoz instance of provideKlavoz, whether a tour runs, and the server config, as signals. */
@Injectable()
export class KlavozService {
  readonly klavoz: Klavoz
  readonly theme?: KlavozTheme
  private readonly active = signal(false)
  private readonly serverConfig = signal<ServerConfig | null>(null)
  /** A tour is running now. */
  readonly tourActive = this.active.asReadonly()
  /** GET /v1/config, null until it arrives (or when the server cannot be reached). */
  readonly config = this.serverConfig.asReadonly()

  constructor() {
    const { instance, ...options } = inject(KLAVOZ_SETUP)
    const klavoz = instance ?? createKlavoz(options as KlavozOptions)
    this.klavoz = klavoz
    this.theme = options.theme
    this.active.set(klavoz.tourActive)
    const offs = [
      klavoz.on('tour:start', () => this.active.set(true)),
      klavoz.on('tour:end', () => this.active.set(false))
    ]
    let live = true
    klavoz.getConfig().then(c => { if (live) this.serverConfig.set(c) }, () => { /* the chat works without it */ })
    inject(DestroyRef).onDestroy(() => {
      live = false
      offs.forEach(off => off())
      if (!instance) klavoz.destroy()
    })
  }
}

/**
 * Creates one Klavoz instance for the app (or uses the `instance` given) and destroys the one it created with the
 * injector: bootstrapApplication(App, { providers: [provideKlavoz({ server: '...' })] }).
 */
export function provideKlavoz(setup: KlavozSetup): EnvironmentProviders {
  return makeEnvironmentProviders([{ provide: KLAVOZ_SETUP, useValue: setup }, KlavozService])
}

/**
 * For apps whose own model calls tools: give `tool` (.openai, .anthropic or .mcp) to the model, and pass the tool
 * call's input to `handle` to start the tour. Call in an injection context (a constructor or a field initializer).
 */
export function injectShowMeTool() {
  const { klavoz } = inject(KlavozService)
  const handle = (input: ShowMeInput | string) => {
    const goal = (typeof input === 'string' ? input : input?.goal ?? '').trim()
    if (!goal) return Promise.resolve()
    return klavoz.startTour({ goal })
  }
  return { tool: showMeTool, handle }
}
