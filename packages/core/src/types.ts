import type {
  ChatRequest, HandoffRequest, ServerConfig, ShowMeInput, StepOutcome, TourEndOutcome, TourMode, TourNextRequest, TourStep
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
  /** End of a played recording. */
  playDone: string
  /** A recorded step whose element is not on the page; {step} is its text. */
  playMissing: string
  /** Fallback error text. */
  error: string
  /** The Show me button. */
  showMe: string
  /** Chip in a chat thread when a tour starts; {goal} is the goal. */
  showingYou: string
  /** Chat UI. */
  chatTitle: string
  /** Shown while the chat is empty. */
  chatIntro: string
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
  /** Header button and form for writing to support. */
  handoff: string
  handoffPlaceholder: string
  handoffSend: string
  handoffSent: string
  handoffFailed: string
  back: string
  /** The nudge shown when the user seems stuck. */
  stuckTitle: string
  stuckText: string
  /** What's new card. */
  announceTitle: string
  dismiss: string
  /** Do it for me. */
  acting: string
  pause: string
  /** A step that is not done for the user (it deletes, pays or sends). */
  yourTurn: string
}

export interface KlavozTheme {
  /** Accent color, default #3D45AA. Every color may be a CSS variable of the app, such as var(--accent), to follow its light and dark mode. */
  accent?: string
  /** Text on the accent color, default white. */
  onAccent?: string
  /** The tour bubble: its background, text, quieter text and borders. Default: a light card. */
  background?: string
  text?: string
  muted?: string
  border?: string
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
  /**
   * Version of your app, changed with every release (the app's version, or the id of an over-the-air update). With it the
   * server shows steps that already led other users there again, without asking the model; a new version starts afresh.
   */
  appVersion?: string
  theme?: KlavozTheme
  /** Shows a per-step metrics line in the bubble. */
  debug?: boolean
  /** Extra selector the screen reader skips (Klavoz's own UI is always skipped). */
  ignore?: string
  labels?: Partial<Labels>
  /**
   * Lets the user write to a person when a tour does not get them there: a button in the tour bubble. The message goes to
   * the server's handoff webhook (see the server's handoff option), or to onRequest when you handle it yourself.
   */
  handoff?: {
    /** Who the user is (id, e-mail), for support. Sent to support only, never to the model. */
    user?: Record<string, string>
    onRequest?(request: HandoffRequest): void | Promise<void>
  }
  /**
   * Offers help when the user seems stuck: clicks again and again on the same thing, the same error twice, or a form left
   * half done. Off by default; true uses the defaults.
   */
  assist?: boolean | AssistOptions
  /** Runs over every text before it leaves the browser, after Klavoz's own masking (e-mails, ids, long numbers, tokens). */
  mask?: (text: string) => string
  /** A show_me tool event of the chat starts a tour with its goal; default true. */
  autoTourFromChat?: boolean
  fetch?: typeof fetch
}

export interface AssistOptions {
  /** The same element clicked this many times within two seconds; default 4, 0 is off. */
  rageClicks?: number
  /** The same alert shown this many times within a minute; default 2, 0 is off. */
  repeatedErrors?: number
  /** A form typed in and then left this long without saving, in ms; default 0 (off). */
  idleMs?: number
  /** At most one offer per page in this time, in ms; default 10 minutes. */
  cooldownMs?: number
  /** Return false to show your own help instead of Klavoz's offer. */
  onStuck?(info: StuckInfo): void | boolean
}

export interface StuckInfo {
  reason: 'rage-click' | 'repeated-error' | 'idle-form'
  route: string
  /** The label of the clicked element, or the alert text. */
  detail: string
}

export interface Announcement {
  /** Shown once per id on a browser: use the version, such as 2.4.0. */
  id: string
  title?: string
  items: { text: string; goal?: string; hint?: string }[]
}

export interface KlavozEvents {
  'tour:start': { tourId: string; goal: string }
  'tour:step': {
    tourId: string; step: TourStep; number: number; screenMs: number; elements: number
    /** recorded: a step of playSteps, shown without a model. */
    mode: 'tagged' | 'untagged' | 'recorded'
    /** What the user did with the step before this one. */
    previous: StepOutcome | null
  }
  'tour:end': { tourId: string; outcome: TourEndOutcome; goalReached: boolean; steps: number }
  'tour:error': { tourId: string; message: string }
  'assist:stuck': StuckInfo
  'handoff:sent': HandoffRequest
}

/** One step of playSteps. */
export interface PlayStep {
  text: string
  waitFor: 'click' | 'input'
  /** Finds the element on the page as it is now; null while it is not there. */
  find(): Element | null
  /** Name of the element, for events. */
  label?: string
}

export interface PlayOptions {
  /** What the steps show; the goal of the tour events. */
  title: string
  steps: PlayStep[]
  /** Step to start at (0 is the first), to go on after a page load. */
  from?: number
  /** Called at once when the user moves on, before the page can navigate away. */
  onProgress?(index: number): void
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
  /**
   * hint: how to reach the goal, when the caller knows it; it helps the model and is never a script.
   * act: do it for me. Klavoz clicks the steps itself; the user still types, and does every step that deletes, pays or
   * sends (and every element marked data-tour-act="never"). The user can pause it.
   */
  startTour(input: { goal: string; model?: string; hint?: string; act?: boolean }): Promise<void>
  /** Shows what's new once per id, with a Show me for each item that has a goal. */
  announce(announcement: Announcement): void
  /** What the next tour request would send from this screen, masked as it would be sent: to check what leaves the browser. */
  preview(goal?: string): TourNextRequest
  /** Writes to support (see options.handoff). */
  requestHandoff(input: { note?: string; goal?: string }): Promise<void>
  /** Shows fixed steps in order (a recording), without a model or a server. */
  playSteps(options: PlayOptions): Promise<void>
  stopTour(): void
  readonly tourActive: boolean
  /** The app signals that the goal was reached (for example after a save): the tour ends. */
  goalReached(): void
  /**
   * The app says what just happened, such as "workflow saved". The tour goes on: the model reads it and decides whether that was the goal
   * or a step on the way. For an action that is often only a part of what the user asked for.
   */
  report(fact: string): void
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
