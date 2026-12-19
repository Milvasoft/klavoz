import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react'
import { Keyboard, View, type GestureResponderEvent } from 'react-native'
import { AppContext, UiContext } from './context.js'
import { behindModal, KlavozLayer } from './Layer.js'
import { labelsEn, type Labels } from './labels.js'
import { DEFAULT_THEME, type KlavozTheme } from './theme.js'
import { TourEngine, type KlavozEvents, type TourSettings } from './tour.js'

export interface KlavozProviderProps extends TourSettings {
  /** The page the user is on: usePathname() of Expo Router, or the current route's name in React Navigation. */
  route: string
  theme?: KlavozTheme
  labels?: Partial<Labels>
  /** The button that opens the question, and its place; false when your app has its own. Default: bottom right. */
  launcher?: boolean | { bottom?: number; right?: number }
  children: ReactNode
}

/** Wraps the whole app: inside the providers the route and the theme come from, outside every screen. */
export function KlavozProvider({ route, theme, labels, launcher = true, children, ...settings }: KlavozProviderProps) {
  const root = useRef<ComponentRef<typeof View>>(null)
  const latest = useRef({ route, settings, texts: { ...labelsEn, ...labels } })
  const [asking, setAsking] = useState(false)
  const [engine] = useState(() => new TourEngine({
    settings: () => latest.current.settings,
    labels: () => latest.current.texts,
    root: () => root.current,
    route: () => latest.current.route,
    onDialog: dialog => {
      if (__DEV__ && behindModal(dialog)) console.warn('Klavoz: the tour is behind an open Modal. Put <KlavozLayer /> inside it, as its last child.')
    }
  }))

  useEffect(() => {
    const moved = latest.current.route !== route
    latest.current = { route, settings, texts: { ...labelsEn, ...labels } }
    if (moved) engine.routeChanged()
  })
  useEffect(() => () => engine.finish('closed'), [engine])

  // Apps hide controls while the keyboard is up, such as a tab bar: the screen is read once it is gone.
  const start = useCallback((goal: string, options?: { model?: string; hint?: string }) => {
    setAsking(false)
    if (!Keyboard.isVisible()) {
      engine.start(goal, options)
      return
    }
    let started = false
    const go = () => {
      if (started) return
      started = true
      gone.remove()
      setTimeout(() => engine.start(goal, options), 350)
    }
    const gone = Keyboard.addListener('keyboardDidHide', go)
    setTimeout(go, 1500)
    Keyboard.dismiss()
  }, [engine])

  // A tap anywhere in the app, told apart from a scroll; it reaches the app as before.
  const down = useRef({ x: 0, y: 0 })
  const touches = {
    onTouchStartCapture: (e: GestureResponderEvent) => {
      down.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }
    },
    onTouchEndCapture: (e: GestureResponderEvent) => {
      const { pageX: x, pageY: y } = e.nativeEvent
      if (Math.abs(x - down.current.x) + Math.abs(y - down.current.y) < 12) engine.tapped(x, y)
    }
  }

  const { bottom = 24, right = 16 } = typeof launcher === 'object' ? launcher : {}
  const shown = !!launcher
  // Compared by content: apps write these objects inline, new with every render.
  const look = JSON.stringify([theme ?? {}, labels ?? {}])
  const ui = useMemo(() => {
    const [colors, texts] = JSON.parse(look) as [KlavozTheme, Partial<Labels>]
    return {
      engine, theme: { ...DEFAULT_THEME, ...colors }, labels: { ...labelsEn, ...texts },
      launcher: shown ? { bottom, right } : null, asking, setAsking, ask: start
    }
  }, [engine, look, shown, bottom, right, asking, start])
  const app = useMemo(() => ({ engine, start, open: () => setAsking(true) }), [engine, start])

  return (
    <AppContext.Provider value={app}>
      <UiContext.Provider value={ui}>
        <View style={{ flex: 1 }}>
          <View ref={root} collapsable={false} style={{ flex: 1 }} {...touches}>{children}</View>
          <KlavozLayer />
        </View>
      </UiContext.Provider>
    </AppContext.Provider>
  )
}

export interface Klavoz {
  /** hint: how to reach the goal, when the caller knows it; it helps the model and is never a script. */
  startTour(input: { goal: string; model?: string; hint?: string }): void
  stopTour(): void
  readonly tourActive: boolean
  /** Opens the question, for a button of your own. */
  openAsk(): void
  /** The app signals that the goal was reached (for example after a save): the tour ends. */
  goalReached(): void
  /** The app says what just happened, such as "list saved"; the tour goes on and the model decides whether that was the goal. */
  report(fact: string): void
  /** What still blocks the goal, keyed by its source; an empty list clears the key. */
  setRequirements(key: string, list: string[]): void
  on<E extends keyof KlavozEvents>(event: E, handler: (payload: KlavozEvents[E]) => void): () => void
}

/** Starts tours and tells them what the app did. Only a tour's start and end draw the component again. */
export function useKlavoz(): Klavoz {
  const app = useContext(AppContext)
  if (!app) throw new Error('useKlavoz needs a <KlavozProvider> above it')
  const { engine, start, open } = app
  const tourActive = useSyncExternalStore(engine.subscribe, () => engine.active)
  return useMemo(() => ({
    startTour: ({ goal, ...options }) => start(goal, options),
    stopTour: () => engine.finish('closed'),
    tourActive,
    openAsk: open,
    goalReached: () => engine.goalReached(),
    report: fact => engine.report(fact),
    setRequirements: (key, list) => engine.setRequirements(key, list),
    on: (event, handler) => engine.on(event, handler)
  }), [engine, start, open, tourActive])
}
