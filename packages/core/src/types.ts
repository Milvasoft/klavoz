import type {
  ChatRequest, ServerConfig, ShowMeInput, TourEndOutcome, TourMode, TourStep
} from '@klavoz/protocol'

/** Every string the Klavoz UI shows. English by default; `labelsTr` is the Turkish set. */
export interface Labels {
  /** Accessible name of the tour bubble. */
  tourTitle: string
  /** Header of a step; {n} is the step number. */
  step: string
  /** Header while the next step is being written. */
  reading: string
  thinking: string
  next: string
  skip: string
  retry: string
  finish: string
  close: string
  timeout: string
  /** Shown when the app reports the goal was reached (klavoz.goalReached()). */
  goalReached: string
  /** Fallback error text. */
  error: string
  /** The Show me button. */
  showMe: string
  /** Chip in a chat thread when a tour starts; {goal} is the goal. */
  showingYou: string
  /** Chat UI. */
  chatTitle: string
  placeholder: string
  send: string
  stop: string
  openChat: string
  minimize: string
  settings: string
  model: string
  defaultModel: string
  temperature: string
  maxTokens: string
  tourMode: string
  modeAuto: string
  modeTagged: string
  modeUntagged: string
  clear: string
}

export interface KlavozTheme {
  /** Accent color, default #3D45AA. */
  accent?: string
  /** Corner radius in px, default 12. */
  radius?: number
  /** Font stack, default the system font. */
  font?: string
  /** z-index of the tour layer, default 2147483000. */
  zIndex?: number
}

export interface KlavozOptions {
  /** Base URL of a Klavoz server; the endpoints are under /v1. */
  server: string
  /** Public project key, sent as Authorization: Bearer. */
  key?: string
  /** How the screen is read; default auto (tagged when the page has data-tour marks). */
  mode?: TourMode
  /** Language of the step texts, such as en or tr; the goal's language when absent. */
  locale?: string
  /** Names from the user's own data, keyed by kind: { connections: ['order-api'] }. */
  userData?: Record<string, string[]>
  theme?: KlavozTheme
  /** Shows a per-step metrics line in the bubble. */
  debug?: boolean
  /** Extra selector the screen reader skips (Klavoz's own UI is always skipped). */
  ignore?: string
  labels?: Partial<Labels>
  /** A show_me tool event of the chat starts a tour with its goal; default true. */
  autoTourFromChat?: boolean
  fetch?: typeof fetch
}

export interface KlavozEvents {
  'tour:start': { tourId: string; goal: string }
  'tour:step': { tourId: string; step: TourStep; number: number; screenMs: number; elements: number; mode: 'tagged' | 'untagged' }
  'tour:end': { tourId: string; outcome: TourEndOutcome; goalReached: boolean; steps: number }
  'tour:error': { tourId: string; message: string }
}

export interface ChatHandlers {
  onDelta?(text: string): void
  onTool?(input: ShowMeInput): void
  onDone?(metrics?: object): void
  onError?(message: string): void
}

export interface ChatClient {
  /** POSTs /v1/chat and streams the answer. The page, user data and locale are filled in when the request has none. */
  send(request: ChatRequest, handlers: ChatHandlers): { abort(): void; done: Promise<void> }
}

export interface Klavoz {
  startTour(input: { goal: string; model?: string }): Promise<void>
  stopTour(): void
  readonly tourActive: boolean
  /** The app signals that the goal was reached (for example after a save). */
  goalReached(): void
  /** What still blocks the goal, keyed by its source; an empty list clears the key. */
  setRequirements(key: string, list: string[]): void
  setUserData(data: Record<string, string[]>): void
  setMode(mode: TourMode): void
  /** GET /v1/config, cached. */
  getConfig(): Promise<ServerConfig>
  chat: ChatClient
  on<E extends keyof KlavozEvents>(event: E, handler: (payload: KlavozEvents[E]) => void): () => void
  /** A small Show me button for an existing chat; returns the unmount function. */
  mountShowMe(container: HTMLElement, getGoal: () => string, options?: { label?: string }): () => void
  /** A minimal floating chat without React; returns the unmount function. */
  mountLauncher(options?: { position?: 'bottom-right' | 'bottom-left'; title?: string }): () => void
  /** The labels in use (defaults merged with options.labels). */
  readonly labels: Labels
  /** The mode set by options or setMode. */
  readonly mode: TourMode
  destroy(): void
}
