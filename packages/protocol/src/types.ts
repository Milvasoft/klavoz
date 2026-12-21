/** How the browser reads the screen: tagged elements only, every visible control, or tagged when the page has tags. */
export type TourMode = 'tagged' | 'untagged' | 'auto'

/** What the user should do with a step's element. */
export type WaitFor = 'click' | 'input' | 'route' | 'none'

/** What the user did with the step shown before. */
export type StepOutcome = 'done' | 'offtrack' | 'skipped' | 'timeout'

/** One element the user can use now, as the browser read it. Ids are only valid for one screen read. */
export interface ScreenElement {
  /** Id for this read, such as e7. */
  id: string
  /** button, link, input:text, combobox... */
  role: string
  /** Visible label, masked; a field says (filled) or (empty), never its value. */
  label: string
  /** The data-tour name, in tagged mode. */
  tour?: string | null
}

/** The screen as the model sees it. */
export interface Screen {
  route: string
  title: string
  /** Facts: a blocking dialog, data-tour-state marks, headings, alert messages. */
  state: string
  /** What still blocks the goal (from the app's own validation). */
  unmet: string[]
  elements: ScreenElement[]
}

/** A step already shown, with what the user did. */
export interface StepHistory {
  target: string | null
  text: string
  outcome: StepOutcome | null
}

export interface TourNextRequest {
  tourId: string
  goal: string
  /** The mode actually used to read this screen (never auto). */
  mode: 'tagged' | 'untagged'
  screen: Screen
  steps: StepHistory[]
  /** Names from the user's own data, keyed by kind: { connections: ['order-api'] }. */
  userData?: Record<string, string[]>
  /** Model id from /v1/config; the server default when absent. */
  model?: string
  /** Browser time spent reading the screen. */
  screenMs?: number
  /** Language for the step text, such as tr or en; the goal's language when absent. */
  locale?: string
  /** How to reach the goal, when the caller knows it (a recorded goal). Read next to the server's own hints. */
  hint?: string
  /** Version of the app. With it the server may show steps that already led others there, until the version changes. */
  version?: string
}

export interface TourStep {
  /** Element id from the screen, or null for a step that only explains. */
  target: string | null
  text: string
  waitFor: WaitFor
  done: boolean
  metrics: StepMetrics
}

export interface StepMetrics {
  modelMs: number
  inputTokens: number | null
  outputTokens: number | null
  /** USD, when the model has a price. */
  cost: number | null
  model: string
  /** The model pointed at an id that was not on the screen (the step is shown without a highlight). */
  inventedTarget: boolean
  /** The step came from earlier tours in the same app version, without a model. */
  replayed?: boolean
}

export type TourEndOutcome = 'done' | 'closed' | 'limit' | 'error' | 'restarted' | 'goal'

export interface TourFinishRequest {
  tourId: string
  mode: 'tagged' | 'untagged'
  outcome: TourEndOutcome
  goalReached: boolean
  steps: number
  /** The goal, for the report of questions that were asked and not answered. Masked like the screen. */
  goal?: string
  /** The page the tour ended on. */
  route?: string
  /** The text of the last step shown, where a tour that did not get there stopped. */
  lastStep?: string
}

/** One question users asked, with how the tours for it ended (GET /v1/tour/goals, admin key). */
export interface GoalReport {
  goal: string
  asked: number
  reached: number
  /** asked minus reached, over asked. */
  missRate: number
  /** How the tours ended, such as { closed: 3, limit: 1 }. */
  endings: Record<string, number>
  /** Pages where tours that did not get there ended, most first. */
  stoppedOn: { route: string; times: number }[]
  /** The last step shown in a tour that did not get there. */
  lastStep?: string
  lastAsked: string
}

/** A user asks for a person: sent on to the app's support (POST /v1/handoff). */
export interface HandoffRequest {
  goal: string
  route: string
  /** The steps shown, with what the user did. */
  steps: StepHistory[]
  /** How the tour ended, or 'open' while it is still on the screen. */
  outcome: TourEndOutcome | 'open'
  /** What the user wrote to support. */
  note?: string
  /** Who the user is, as the app passed it in options.handoff.user. Never sent to the model. */
  user?: Record<string, string>
  tourId?: string
  version?: string
}

export interface TourStats {
  mode: 'tagged' | 'untagged'
  started: number
  finished: number
  goalReached: number
  completionRate: number
  steps: number
  /** Of the steps, those shown again without a model. */
  replayed: number
  invalidTargets: number
  failures: number
  averageModelMs: number
  averageScreenMs: number
  inputTokens: number
  outputTokens: number
  cost: number
}

/** A model the server offers, for the chat's model settings. */
export interface ModelOption {
  /** provider/model, such as anthropic/claude-haiku-5-5. */
  id: string
  label: string
  provider: string
  /** USD per million tokens. */
  price?: { input: number; output: number }
  /** false: the model has no temperature setting, so the chat does not show one. */
  temperature?: false
}

export interface ServerConfig {
  models: ModelOption[]
  defaultModel: string
  /** The model tour steps use unless the request names one (a fast, cheap model). */
  tourModel: string
  features: { chat: boolean; tour: boolean; handoff?: boolean }
  app?: { name: string }
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatSettings {
  model?: string
  temperature?: number
  maxTokens?: number
}

export interface ChatRequest {
  messages: ChatMessage[]
  settings?: ChatSettings
  /** Lets the chat start a tour through the show_me tool. */
  allowTours?: boolean
  /** Route and title of the page the user is on, for context. */
  page?: { route: string; title: string }
  userData?: Record<string, string[]>
  locale?: string
}

/** Server-sent events of /v1/chat, one JSON object per data: line. */
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: 'show_me'; input: ShowMeInput }
  | { type: 'done'; metrics?: Partial<StepMetrics> }
  | { type: 'error'; message: string }

export interface ShowMeInput {
  /** What the user wants to do, in their words. */
  goal: string
}

/** A goal the app knows how to reach; helps the model, never a script. */
export interface GoalHint {
  id: string
  /** Words that select this hint when they appear in the goal. */
  match?: string[]
  /** How to get there, in a sentence or two. */
  hint: string
  /** When the goal counts as reached, such as "the state says contact-saved". */
  doneWhen?: string
}

/**
 * Something the user can go to or use, also when it is not on the screen they are on. The list of places is the app's
 * map: it lets a tour lead to a control on another page, in a tab or in a menu.
 */
export interface AppPlace {
  /** The control's data-tour. */
  tour: string
  /** What it says on the screen. */
  label: string
  /** The page it is on, such as /settings or /projects/:id/settings. Leave it out for what is on every page. */
  route?: string
  /** The tags to use, in order, until it shows: menu items, tabs, buttons that open its dialog. */
  open?: string[]
  /** What it is for, with the words users would ask with. */
  does?: string
  /** What must be true first, such as "admin role" or "a saved project". */
  needs?: string
}

/** What the server is told about the app, once. */
export interface AppKnowledge {
  app: { name: string; description: string }
  goals?: GoalHint[]
  /** The app's map, kept next to the code (see the klavoz skill and `klavoz-server check`). */
  places?: AppPlace[]
}
