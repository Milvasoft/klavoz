import type { TourEndOutcome, TourMode, TourStep } from '@klavoz/protocol'

/**
 * The part of the `klavoz` core API the extension uses. The core is injected as its IIFE bundle (global `Klavoz`),
 * never imported, so these types are declared here against its contract.
 */
export interface KlavozExtOptions {
  server: string
  key?: string
  mode?: TourMode
  locale?: string
  debug?: boolean
  ignore?: string
  fetch?: typeof fetch
}

export interface KlavozEventMap {
  'tour:start': { tourId: string; goal: string }
  'tour:step': { tourId: string; step: TourStep; number: number; screenMs: number; elements: number; mode: 'tagged' | 'untagged' }
  'tour:end': { tourId: string; outcome: TourEndOutcome; goalReached: boolean; steps: number }
  'tour:error': { tourId: string; message: string }
}

export interface KlavozInstance {
  startTour(input: { goal: string; model?: string }): Promise<void>
  stopTour(): void
  readonly tourActive?: boolean
  setMode(mode: TourMode): void
  on<E extends keyof KlavozEventMap>(event: E, handler: (payload: KlavozEventMap[E]) => void): () => void
  mountLauncher(options?: { position?: 'bottom-right' | 'bottom-left'; title?: string }): () => void
  destroy(): void
}

export interface KlavozGlobal {
  createKlavoz(options: KlavozExtOptions): KlavozInstance
}

export function klavozGlobal(): KlavozGlobal | null {
  const g = (globalThis as { Klavoz?: KlavozGlobal }).Klavoz
  return g && typeof g.createKlavoz === 'function' ? g : null
}
