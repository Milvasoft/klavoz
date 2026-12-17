import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { createKlavoz, type Klavoz, type KlavozOptions, type KlavozTheme, type ServerConfig } from 'klavoz'

export interface KlavozContextValue {
  klavoz: Klavoz
  /** A tour is running now. */
  tourActive: boolean
  /** GET /v1/config, null until it arrives (or when the server cannot be reached). */
  config: ServerConfig | null
  theme?: KlavozTheme
}

const KlavozContext = createContext<KlavozContextValue | null>(null)

export type KlavozProviderProps = { children?: ReactNode } & (
  | (KlavozOptions & { instance?: undefined })
  | (Partial<KlavozOptions> & { instance: Klavoz })
)

/**
 * Creates one Klavoz instance for the tree (or uses the `instance` given) and destroys the one it created on unmount.
 * userData and mode changes are passed to the instance.
 */
export function KlavozProvider(props: KlavozProviderProps) {
  const { children, instance, ...options } = props
  const optionsRef = useRef(options as KlavozOptions)
  optionsRef.current = options as KlavozOptions
  const owned = !instance
  const ref = useRef<Klavoz | null>(null)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  if (owned && !ref.current) ref.current = createKlavoz(optionsRef.current)
  const klavoz = instance ?? (ref.current as Klavoz)

  useEffect(() => {
    if (!owned) return
    // Strict mode unmounts and mounts again: the destroyed instance is replaced.
    if (!ref.current) { ref.current = createKlavoz(optionsRef.current); rerender() }
    const created = ref.current
    return () => {
      created.destroy()
      if (ref.current === created) ref.current = null
    }
  }, [owned])

  // Later changes of these props reach the instance (the first values were given to createKlavoz).
  const userData = options.userData
  const mode = options.mode
  const first = useRef({ userData, mode })
  useEffect(() => { if (userData && userData !== first.current.userData) klavoz.setUserData(userData) }, [klavoz, userData])
  useEffect(() => { if (mode && mode !== first.current.mode) klavoz.setMode(mode) }, [klavoz, mode])

  const [tourActive, setTourActive] = useState(klavoz.tourActive)
  useEffect(() => {
    setTourActive(klavoz.tourActive)
    const offs = [
      klavoz.on('tour:start', () => setTourActive(true)),
      klavoz.on('tour:end', () => setTourActive(false))
    ]
    return () => offs.forEach(off => off())
  }, [klavoz])

  const [config, setConfig] = useState<ServerConfig | null>(null)
  useEffect(() => {
    let live = true
    klavoz.getConfig().then(c => { if (live) setConfig(c) }, () => { /* the chat works without it */ })
    return () => { live = false }
  }, [klavoz])

  return (
    <KlavozContext.Provider value={{ klavoz, tourActive, config, theme: options.theme }}>
      {children}
    </KlavozContext.Provider>
  )
}

/** The Klavoz instance of the nearest KlavozProvider, whether a tour runs, and the server config. */
export function useKlavoz(): KlavozContextValue {
  const value = useContext(KlavozContext)
  if (!value) throw new Error('useKlavoz must be used inside <KlavozProvider>')
  return value
}
