import { createContext } from 'react'
import type { Labels } from './labels.js'
import type { DEFAULT_THEME } from './theme.js'
import type { TourEngine } from './tour.js'

export interface Ui {
  engine: TourEngine
  theme: typeof DEFAULT_THEME & { font?: string }
  labels: Labels
  launcher: { bottom: number; right: number } | null
  asking: boolean
  setAsking: (asking: boolean) => void
  ask: (goal: string) => void
}

/** Everything the layer draws with; changes while the user asks. */
export const UiContext = createContext<Ui | null>(null)

export interface App {
  engine: TourEngine
  start: (goal: string, options?: { model?: string; hint?: string }) => void
  open: () => void
}

/** What the app's own components use. It never changes, so they do not draw again with every step. */
export const AppContext = createContext<App | null>(null)
