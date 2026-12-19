import { cut, maskPersonal } from '@klavoz/protocol'
import type { ParsedStep, ScreenElement, TourFinishRequest, TourNextRequest } from '@klavoz/protocol'

export interface ReplayOptions {
  /** Finished tours that must have taken a step before it is shown again without the model. Default 2. */
  minTours?: number
  /** Days after which a step is written anew, also in the same version. Default 30. */
  maxAgeDays?: number
}

/** App versions kept side by side: not everyone has the newest one yet (an app store, an open tab). */
const MAX_VERSIONS = 3
const MAX_GOALS = 500
const MAX_SITUATIONS = 60
const MAX_WORDINGS = 8
const MAX_OPEN_TOURS = 5000
/** Most known questions a new one is compared with. */
const MAX_KNOWN = 60

interface Wording {
  text: string
  /** Words of the text that came from that user's own screen, question or data. */
  borrowed: string[]
}

interface Kept {
  role: string
  /** The target's data-tour, else its label without its state; null for the closing step. */
  name: string | null
  tagged: boolean
  mark: string
  waitFor: ParsedStep['waitFor']
  done: boolean
  /** The same step as written for different users; each is shown to those who have its borrowed words. */
  wordings: Wording[]
  /** Everything on the screen; the closing step needs the same screen again. */
  screen: string
  tours: number
  shown: number
  failed: number
  at: number
}

interface Goal {
  text: string
  situations: Map<string, Kept[]>
}

interface Version {
  goals: Map<string, Goal>
  /** Another wording of a known question. */
  same: Map<string, string>
}

interface Taken {
  text: string
  situation: string
  route: string
  step: Kept | null
  /** The kept step that was shown, when it was one. */
  replayed: Kept | null
  failed: boolean
  done: boolean
}

interface OpenTour {
  version: string
  goal: string
  words: Set<string>
  taken: Map<number, Taken>
}

/**
 * Steps of tours that reached their goal, shown again to the next user who asks the same on the same screen, so the model
 * is not asked twice for one answer. It is not a script: every step is checked against the screen the user is on, and
 * anything unexpected goes to the model. Steps belong to the version of the app they were written in. Kept in memory.
 */
export class ReplayStore {
  private versions = new Map<string, Version>()
  private tours = new Map<string, OpenTour>()
  private minTours: number
  private maxAge: number

  constructor(options: ReplayOptions = {}, private now: () => number = Date.now) {
    this.minTours = Math.max(1, Math.floor(options.minTours ?? 2))
    this.maxAge = (options.maxAgeDays ?? 30) * 86_400_000
  }

  /** The step to show without the model, or null. Call it for every step, also when it is then written by the model. */
  find(request: TourNextRequest, scope: string): ParsedStep | null {
    if (!request.version || !request.tourId) return null
    const version = this.version(request.version)
    let tour = this.tours.get(request.tourId)
    if (!tour) {
      const own = goalKey(request, scope)
      tour = { version: request.version, goal: version.same.get(own) ?? own, words: new Set(), taken: new Map() }
      put(this.tours, request.tourId, tour, MAX_OPEN_TOURS)
    }
    for (const w of inputWords(request)) tour.words.add(w)
    // The client sends the steps back: what the server did not write itself is the user's own too.
    request.steps.forEach((s, i) => {
      for (const w of words(`${s.target ?? ''} ${s.text === tour.taken.get(i)?.text ? '' : s.text}`)) tour.words.add(w)
    })

    const last = request.steps.at(-1)?.outcome ?? null
    const before = tour.taken.get(request.steps.length - 1)
    if (last && last !== 'done' && before && !before.failed) {
      before.failed = true
      if (before.replayed) this.fail(version, tour.goal, before)
    }
    // The user left the path, or asks about a screen this tour was on before: the model looks at it.
    if (last && last !== 'done') return null
    const situation = situationOf(request)
    for (const [i, t] of tour.taken) if (i !== request.steps.length && t.situation === situation) return null

    const kept = this.usable(version.goals.get(tour.goal)?.situations.get(situation))[0]
    if (!kept || (kept.done && kept.screen !== screenOf(request))) return null
    const wording = kept.wordings.find(x => x.borrowed.every(w => has(tour!.words, w)))
    if (!wording) return null
    let target: string | null = null
    if (kept.name !== null) {
      const found = request.screen.elements.filter(e => sameTarget(kept, e))
      if (found.length !== 1) return null
      target = found[0].id
    }
    kept.shown++
    tour.taken.set(request.steps.length, { text: wording.text, situation, route: routeOf(request), step: kept, replayed: kept, failed: false, done: kept.done })
    return { target, text: wording.text, waitFor: kept.waitFor, done: kept.done, inventedTarget: false }
  }

  /** Remembers what the model wrote, until the tour ends. */
  wrote(request: TourNextRequest, step: ParsedStep): void {
    const tour = this.tours.get(request.tourId)
    if (!tour) return
    const element = step.target ? request.screen.elements.find(e => e.id === step.target) : undefined
    // A step that only explains says nothing about where to go.
    const keep = step.done || !!element
    tour.taken.set(request.steps.length, {
      text: step.text,
      situation: situationOf(request),
      route: routeOf(request),
      replayed: null,
      failed: false,
      done: step.done,
      step: keep
        ? {
            role: element?.role ?? '',
            name: element ? nameOf(element) : null,
            tagged: !!element?.tour,
            mark: element ? markOf(element) : '',
            waitFor: step.waitFor,
            done: step.done,
            wordings: [{ text: step.text, borrowed: words(step.text).filter(w => has(tour.words, w)) }],
            screen: screenOf(request),
            tours: 1,
            shown: 0,
            failed: 0,
            at: this.now()
          }
        : null
    })
  }

  /** Keeps the steps of a tour that got there; drops the others. */
  finish(request: TourFinishRequest): void {
    const tour = this.tours.get(request.tourId)
    if (!tour) return
    this.tours.delete(request.tourId)
    const taken = [...tour.taken].sort((a, b) => a[0] - b[0]).map(([, t]) => t)
    const reached = request.goalReached || request.outcome === 'goal' || (request.outcome === 'done' && !!taken.at(-1)?.done)
    const version = this.versions.get(tour.version)
    if (!reached || !version) return

    // A tour that came back to a page may have gone the wrong way first; what it did in between is not kept.
    const detour = new Set<number>()
    taken.forEach((t, i) => {
      for (let j = taken.length - 1; j > i + 1; j--) {
        if (taken[j].route === t.route && taken.slice(i + 1, j).some(x => x.route !== t.route)) {
          for (let k = i; k < j; k++) detour.add(k)
          break
        }
      }
    })
    let goal = version.goals.get(tour.goal)
    goal ??= { text: tour.goal.slice(tour.goal.indexOf('\n') + 1), situations: new Map() }
    put(version.goals, tour.goal, goal, MAX_GOALS)
    const situations = goal.situations
    taken.forEach((t, i) => {
      if (!t.step || t.replayed || t.failed || detour.has(i)) return
      const list = (situations.get(t.situation) ?? []).filter(k => this.fresh(k))
      const same = list.find(k => k.name === t.step!.name && k.role === t.step!.role && k.mark === t.step!.mark && k.waitFor === t.step!.waitFor && k.done === t.step!.done && (!k.done || k.screen === t.step!.screen))
      if (same) {
        same.tours++
        // The wordings with the least of one user's own words come first: they fit the most others.
        const key = (w: Wording) => [...w.borrowed].sort().join(' ')
        const added = t.step.wordings.filter(w => !same.wordings.some(x => key(x) === key(w)))
        same.wordings = [...same.wordings, ...added].sort((a, b) => a.borrowed.length - b.borrowed.length).slice(0, MAX_WORDINGS)
      }
      else list.push(t.step)
      put(situations, t.situation, list.slice(-5), MAX_SITUATIONS)
    })
  }

  /** Known questions a new one may be another wording of; empty when there is nothing to compare. */
  known(request: TourNextRequest, scope: string): string[] {
    const version = request.version ? this.versions.get(request.version) : undefined
    const tour = this.tours.get(request.tourId)
    if (!version || !tour || request.steps.length || version.same.has(goalKey(request, scope)) || version.goals.has(tour.goal)) return []
    const prefix = goalKey({ ...request, goal: '' }, scope)
    return [...version.goals].filter(([key, g]) => key.startsWith(prefix) && g.situations.size).map(([, g]) => g.text).slice(-MAX_KNOWN)
  }

  /** The new question asks the same as a known one (null: none of them). */
  match(request: TourNextRequest, scope: string, text: string | null): void {
    const version = request.version ? this.versions.get(request.version) : undefined
    const tour = this.tours.get(request.tourId)
    if (!version || !tour) return
    const own = goalKey(request, scope)
    const key = text === null ? own : goalKey({ ...request, goal: '' }, scope) + text
    if (text !== null && !version.goals.has(key)) return
    put(version.same, own, key, MAX_GOALS * 4)
    tour.goal = key
  }

  private version(name: string): Version {
    const version = this.versions.get(name) ?? { goals: new Map(), same: new Map() }
    put(this.versions, name, version, MAX_VERSIONS)
    return version
  }

  private fresh = (k: Kept) => this.now() - k.at < this.maxAge

  private usable(list: Kept[] | undefined): Kept[] {
    return (list ?? []).filter(k => k.tours >= this.minTours && this.fresh(k)).sort((a, b) => b.tours - a.tours)
  }

  /** Users keep leaving this step: it is forgotten, and written anew. */
  private fail(version: Version, goal: string, taken: Taken): void {
    const kept = taken.replayed!
    kept.failed++
    if (kept.failed < 2 || kept.failed * 3 <= kept.shown) return
    const situations = version.goals.get(goal)?.situations
    const list = situations?.get(taken.situation)?.filter(k => k !== kept)
    if (list) situations!.set(taken.situation, list)
  }
}

const MARK = / \((?:selected|not selected|open|filled|empty|checked|unchecked)\b[^()]*\)$/

const markOf = (e: ScreenElement) => MARK.exec(e.label)?.[0].trim() ?? ''
const nameOf = (e: ScreenElement) => e.tour || e.label.replace(MARK, '')

const sameTarget = (k: Kept, e: ScreenElement) => e.role === k.role && !!e.tour === k.tagged && nameOf(e) === k.name && markOf(e) === k.mark

/** The route without what differs per record: every part with a digit in it. */
const routeOf = (r: TourNextRequest) => r.screen.route.replace(/[^/?&=#]*\d[^/?&=#]*/g, ':id')

/**
 * What decides the next step besides the elements: the page, a dialog or a message on it, what is missing, what is
 * filled in or chosen, and what the user just did. Headings are left out (they often name the user's own things).
 */
function situationOf(r: TourNextRequest): string {
  const state = r.screen.state.replace(/(^|; )headings: .*?(?=; messages: |$)/, '')
  const chosen = r.screen.elements.filter(e => MARK.test(e.label)).map(e => `${e.role}|${nameOf(e)}|${markOf(e)}`).sort()
  return JSON.stringify([r.mode, routeOf(r), state, r.screen.unmet, chosen, r.steps.at(-1)?.target?.replace(MARK, '') ?? null])
}

const screenOf = (r: TourNextRequest) => JSON.stringify([r.screen.title, r.screen.state, r.screen.elements.map(e => `${e.role}|${e.label}|${e.tour ?? ''}`)])

const words = (text: string) => [...new Set(text.toLowerCase().normalize('NFKC').replace(/\u0307/g, '').replace(/ı/g, 'i').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean))]

/** Everything in the request that is the user's own and not the app's description. */
const inputWords = (r: TourNextRequest) => words([
  r.goal, r.screen.route, r.screen.title, r.screen.state, ...r.screen.unmet, ...r.screen.elements.map(e => e.label), ...Object.values(r.userData ?? {}).flat()
].join(' '))

/** Endings differ (Ayarlar, Ayarlar'da): longer words match by their beginning. */
function has(all: Set<string>, word: string): boolean {
  if (all.has(word)) return true
  if (word.length < 3 || /^\d+$/.test(word)) return false
  for (const w of all) if (w.length > 2 && (w.startsWith(word) || word.startsWith(w))) return true
  return false
}

function goalKey(r: TourNextRequest, scope: string): string {
  const goal = words(maskPersonal(cut(r.goal, 300))).join(' ')
  return `${[scope, r.mode, r.locale ?? '', r.hint ?? ''].join('|').replace(/\n/g, ' ')}\n${goal}`
}

/** Sets an entry as the newest one and drops the oldest past the limit. */
function put<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) map.delete(map.keys().next().value!)
}
