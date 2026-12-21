import { inject, onScopeDispose, provide, readonly, ref, shallowRef, type App, type InjectionKey, type Plugin, type Ref } from 'vue'
import { createKlavoz, type Klavoz, type KlavozOptions, type KlavozTheme, type ServerConfig } from 'klavoz'

export interface KlavozContext {
  klavoz: Klavoz
  /** A tour is running now. */
  tourActive: Readonly<Ref<boolean>>
  /** GET /v1/config, null until it arrives (or when the server cannot be reached). */
  config: Readonly<Ref<ServerConfig | null>>
  theme?: KlavozTheme
}

/** Options for a new instance, or an instance made elsewhere (then it is not destroyed here). */
export type KlavozSetup =
  | (KlavozOptions & { instance?: undefined })
  | (Partial<KlavozOptions> & { instance: Klavoz })

export const klavozKey: InjectionKey<KlavozContext> = Symbol('klavoz')

function createContext(setup: KlavozSetup): { context: KlavozContext; dispose(): void } {
  const { instance, ...options } = setup
  const klavoz = instance ?? createKlavoz(options as KlavozOptions)
  const tourActive = ref(klavoz.tourActive)
  const config = shallowRef<ServerConfig | null>(null)
  const offs = [
    klavoz.on('tour:start', () => { tourActive.value = true }),
    klavoz.on('tour:end', () => { tourActive.value = false })
  ]
  let live = true
  klavoz.getConfig().then(c => { if (live) config.value = c }, () => { /* the chat works without it */ })
  const context: KlavozContext = { klavoz, tourActive: readonly(tourActive), config: readonly(config) as Readonly<Ref<ServerConfig | null>>, theme: options.theme }
  return {
    context,
    dispose() {
      live = false
      offs.forEach(off => off())
      if (!instance) klavoz.destroy()
    }
  }
}

/**
 * A Vue plugin that creates one Klavoz instance for the app (or uses the `instance` given) and destroys the one it
 * created when the app unmounts: app.use(createKlavozPlugin({ server: '...' })).
 */
export function createKlavozPlugin(setup: KlavozSetup): Plugin {
  return {
    install(app: App) {
      const { context, dispose } = createContext(setup)
      app.provide(klavozKey, context)
      app.onUnmount(dispose)
    }
  }
}

/**
 * The same as the plugin for one component and its children: call it in setup(). The instance it created is destroyed
 * when the component unmounts.
 */
export function provideKlavoz(setup: KlavozSetup): KlavozContext {
  const { context, dispose } = createContext(setup)
  provide(klavozKey, context)
  onScopeDispose(dispose)
  return context
}

/** The Klavoz instance of the plugin or the nearest provideKlavoz, whether a tour runs, and the server config. */
export function useKlavoz(): KlavozContext {
  const value = inject(klavozKey, null)
  if (!value) throw new Error('useKlavoz needs createKlavozPlugin or provideKlavoz')
  return value
}
