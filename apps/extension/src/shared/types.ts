import type { StepMetrics, TourEndOutcome, TourMode, WaitFor } from '@klavoz/protocol'

/** Connection and tour settings, in chrome.storage.sync (the admin key is kept in chrome.storage.local). */
export interface Settings {
  /** Base URL of the Klavoz server, such as http://localhost:8787 or the Klavoz Cloud URL. */
  server: string
  /** Public project key, sent as Authorization: Bearer. */
  key: string
  mode: TourMode
  /** Language of the step texts; empty means the goal's language. */
  locale: string
  debug: boolean
}

export const DEFAULT_SETTINGS: Settings = { server: 'http://localhost:8787', key: '', mode: 'auto', locale: '', debug: false }

/** An element the owner tagged: the content script sets data-tour="name" on whatever matches the selector. */
export interface TagRecord {
  name: string
  selector: string
  label: string
  role: string
  /** Lowercase tag name, for the HTML snippet. */
  tagName: string
  createdAt: number
}

/** One click while recording a goal. */
export interface RecordedStep {
  selector: string
  label: string
  role: string
  tagName: string
  /** location.pathname + search when it was clicked. */
  route: string
  /** The data-tour name the element had, if any. */
  tour?: string | null
}

/** A goal recorded by clicking through it; exported as a GoalHint. */
export interface GoalRecording {
  id: string
  /** A sample of how a user asks for it; the match words come from here. */
  question: string
  steps: RecordedStep[]
  doneWhen?: string
  /** Hand-edited hint; the arrow-joined step labels when absent. */
  hint?: string
  createdAt: number
}

/** Everything recorded for one origin, in chrome.storage.local under site:<origin>. */
export interface SiteData {
  tags: TagRecord[]
  goals: GoalRecording[]
}

/** Per-tab state the background keeps in chrome.storage.session, so it survives reloads of the page. */
export interface TabState {
  launcher: boolean
  /** Recording a goal: the content script resumes passive recording after a full page load. */
  recording: boolean
  /** A recorded goal being played, and the step it is at: it goes on after a full page load. */
  playing: { goalId: string; index: number } | null
}

/** One step of a tour as the Watch tab shows it. */
export interface StepLog {
  number: number
  text: string
  target: string | null
  targetLabel: string | null
  waitFor: WaitFor
  done: boolean
  /** What the user did with this step (known when the next step is requested). */
  outcome: string | null
  screenMs: number
  elements: number
  mode: 'tagged' | 'untagged' | 'recorded'
  metrics: StepMetrics
  at: number
}

export interface TourLog {
  tourId: string
  goal: string
  startedAt: number
  steps: StepLog[]
  end?: { outcome: TourEndOutcome; goalReached: boolean; steps: number; at: number }
  error?: string
}

/** Events the content script sends; the background logs the tour ones and the side panel shows all. */
export type ExtEvent =
  | { kind: 'ready'; url: string; klavoz: boolean; error?: string }
  | { kind: 'tour:start'; tourId: string; goal: string; at: number }
  | {
    kind: 'tour:step'; tourId: string; number: number; screenMs: number; elements: number; mode: 'tagged' | 'untagged' | 'recorded'
    step: { target: string | null; text: string; waitFor: WaitFor; done: boolean; metrics: StepMetrics }
    targetLabel: string | null; at: number
    /** Played recordings: what the user did with the step before. */
    previous?: string | null
  }
  | { kind: 'tour:outcomes'; tourId: string; outcomes: (string | null)[] }
  | { kind: 'tour:end'; tourId: string; outcome: TourEndOutcome; goalReached: boolean; steps: number; at: number }
  | { kind: 'tour:error'; tourId: string; message: string }
  | { kind: 'picked'; selector: string; label: string; role: string; tagName: string; tour: string | null; extTag: string | null; matches: number }
  | { kind: 'play:progress'; goalId: string; index: number }
  | { kind: 'play:end' }
  | { kind: 'pick:end' }
  | { kind: 'recorded'; step: RecordedStep }
  | { kind: 'record:end' }

/** Commands the side panel sends to the content script of a tab (through the background). */
export type TabCommand =
  | { cmd: 'status' }
  | { cmd: 'startTour'; goal: string; model?: string; hint?: string }
  /** Plays a recorded goal of this site from its first step. */
  | { cmd: 'play'; goalId: string }
  | { cmd: 'stopTour' }
  | { cmd: 'setMode'; mode: TourMode }
  | { cmd: 'launcher'; on: boolean }
  | { cmd: 'pick'; on: boolean }
  | { cmd: 'recordGoal'; on: boolean }
  | { cmd: 'highlight'; selector: string }
  | { cmd: 'destroy' }

export interface TabStatus {
  url: string
  klavoz: boolean
  error?: string
  tourActive: boolean
  mode: TourMode
  tagsApplied: number
  picking: boolean
  recording: boolean
  launcher: boolean
}

/** Messages to the background (runtime.sendMessage). */
export type BackgroundMessage =
  | { type: 'enable'; tabId: number; origin: string }
  | { type: 'disable'; tabId: number; origin: string }
  | { type: 'command'; tabId: number; command: TabCommand }
  | { type: 'hello' }
  | { type: 'event'; event: ExtEvent }
  | { type: 'clearLog'; tabId: number }

/** From the background to the side panel: the toolbar button was clicked, so the tab's address can be read now. */
export interface PanelMessage { type: 'panel:refresh' }

/** Messages to a content script (tabs.sendMessage). */
export interface ContentMessage { type: 'command'; command: TabCommand }

export type Reply<T = unknown> = { ok: true; data?: T } | { ok: false; error: string }
