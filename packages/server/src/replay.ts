import { cut, maskPersonal } from '@klavoz/protocol'
import type { ParsedStep, ScreenElement, TourFinishRequest, TourNextRequest } from '@klavoz/protocol'
import { hash } from './hash.js'
import { MemoryReplay } from './replay-data.js'
import type { Kept, ReplayData, Wording } from './replay-data.js'

export interface ReplayOptions {
  /** Finished tours that must have taken a step before it is shown again without the model. Default 2. */
  minTours?: number
  /** Days after which a step is written anew, also in the same version. Default 30. */
  maxAgeDays?: number
}

const MAX_WORDINGS = 8
/** Most known questions a new one is compared with. */
const MAX_KNOWN = 60

export const maxAgeMs = (options: ReplayOptions) => (options.maxAgeDays ?? 30) * 86_400_000

/**
 * Steps of tours that reached their goal, shown again to the next user who asks the same on the same screen, so the model
 * is not asked twice for one answer. It is not a script: every step is checked against the screen the user is on, and
 * anything unexpected goes to the model. Steps belong to the version of the app they were written in.
 */
export class ReplayStore {
  private minTours: number
  private maxAge: number

  constructor(options: ReplayOptions = {}, private now: () => number = Date.now, private data: ReplayData = new MemoryReplay()) {
    this.minTours = Math.max(1, Math.floor(options.minTours ?? 2))
    this.maxAge = maxAgeMs(options)
  }

  /** The step to show without the model, or null. Call it for every step, also when it is then written by the model. */
  async find(request: TourNextRequest, scope: string): Promise<ParsedStep | null> {
    if (!request.version || !request.tourId) return null
    const situation = await hash(situationOf(request))
    let tour = await this.data.tour(request.tourId)
    if (!tour) {
      const own = goalKey(request, scope)
      const goal = await this.data.sameAs(request.version, own) ?? own
      tour = { version: request.version, goal, partial: request.steps.length > 0, words: [], taken: {} }
    }
    const taken = tour.taken
    const all = new Set(tour.words)
    for (const w of inputWords(request)) all.add(w)
    // The client sends the steps back: what the server did not write itself is the user's own too.
    request.steps.forEach((s, i) => {
      for (const w of words(`${s.target ?? ''} ${s.text === taken[i]?.text ? '' : s.text}`)) all.add(w)
    })
    tour.words = [...all]

    const at = request.steps.length
    const last = request.steps.at(-1)?.outcome ?? null
    const before = taken[at - 1]
    let left: string | null = null
    if (last && last !== 'done' && before && !before.failed) {
      before.failed = true
      left = before.replayed
    }
    // The user left the path, or asks about a screen this tour was on before: the model looks at it.
    const again = Object.entries(taken).some(([i, t]) => Number(i) !== at && t.situation === situation)
    const kept = (!last || last === 'done') && !again ? this.usable(await this.data.kept(tour.version, tour.goal, situation))[0] : undefined
    const shown = kept ? await fitting(kept, request, all) : null
    if (kept && shown) taken[at] = { text: shown.text, situation, route: routeOf(request), step: null, replayed: kept.id, failed: false, done: kept.done }

    await Promise.all([
      this.data.saveTour(request.tourId, tour),
      this.data.touch(tour.version),
      left ? this.fail(tour.version, tour.goal, before.situation, left) : null,
      kept && shown ? this.data.update(tour.version, tour.goal, situation, list => list.map(k => k.id === kept.id ? { ...k, shown: k.shown + 1 } : k)) : null
    ])
    return shown
  }

  /** Remembers what the model wrote, until the tour ends. */
  async wrote(request: TourNextRequest, step: ParsedStep): Promise<void> {
    const situation = await hash(situationOf(request))
    const screen = await hash(screenOf(request))
    const tour = await this.data.tour(request.tourId)
    if (!tour) return
    const own = new Set(tour.words)
    const element = step.target ? request.screen.elements.find(e => e.id === step.target) : undefined
    const what = {
      role: element?.role ?? '',
      name: element ? nameOf(element) : null,
      tagged: !!element?.tour,
      mark: element ? markOf(element) : '',
      waitFor: step.waitFor,
      done: step.done
    }
    // A step that only explains says nothing about where to go.
    const keep = (step.done || !!element) && !tour.partial
    tour.taken[request.steps.length] = {
      text: step.text,
      situation,
      route: routeOf(request),
      replayed: null,
      failed: false,
      done: step.done,
      step: keep
        ? {
            id: await hash(JSON.stringify([...Object.values(what), step.done ? screen : ''])),
            ...what,
            wordings: [{ text: step.text, borrowed: words(step.text).filter(w => has(own, w)) }],
            screen,
            tours: 1,
            shown: 0,
            failed: 0,
            at: this.now()
          }
        : null
    }
    await this.data.saveTour(request.tourId, tour)
  }

  /** Keeps the steps of a tour that got there; drops the others. */
  async finish(request: TourFinishRequest): Promise<void> {
    const tour = await this.data.tour(request.tourId)
    if (!tour) return
    await this.data.dropTour(request.tourId)
    const taken = Object.entries(tour.taken).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, t]) => t)
    const reached = request.goalReached || request.outcome === 'goal' || (request.outcome === 'done' && !!taken.at(-1)?.done)
    if (!reached) return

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
    for (const [i, { step, failed, situation }] of taken.entries()) {
      if (!step || failed || detour.has(i)) continue
      await this.data.update(tour.version, tour.goal, situation, all => {
        const list = all.filter(k => this.fresh(k))
        if (!list.some(k => k.id === step.id)) return [...list, step].slice(-5)
        return list.map(k => k.id === step.id ? { ...k, tours: k.tours + 1, wordings: merge(k.wordings, step.wordings) } : k)
      })
    }
  }

  /** Known questions a new one may be another wording of; empty when there is nothing to compare. */
  async known(request: TourNextRequest, scope: string): Promise<string[]> {
    if (!request.version || request.steps.length) return []
    const prefix = goalKey({ ...request, goal: '' }, scope)
    const own = goalKey(request, scope)
    const goals = (await this.data.goals(request.version)).filter(g => g.startsWith(prefix))
    if (!goals.length || goals.includes(own) || await this.data.sameAs(request.version, own) !== null) return []
    return goals.map(g => g.slice(prefix.length)).slice(-MAX_KNOWN)
  }

  /** The new question asks the same as a known one (null: none of them). */
  async match(request: TourNextRequest, scope: string, text: string | null): Promise<void> {
    if (!request.version) return
    const own = goalKey(request, scope)
    const key = text === null ? own : goalKey({ ...request, goal: '' }, scope) + text
    await this.data.setSame(request.version, own, key)
    const tour = await this.data.tour(request.tourId)
    if (!tour || tour.goal === key) return
    tour.goal = key
    await this.data.saveTour(request.tourId, tour)
  }

  private fresh = (k: Kept) => this.now() - k.at < this.maxAge

  private usable(list: Kept[]): Kept[] {
    return list.filter(k => k.tours >= this.minTours && this.fresh(k)).sort((a, b) => b.tours - a.tours)
  }

  /** Users keep leaving this step: it is forgotten, and written anew. */
  private fail(version: string, goal: string, situation: string, id: string): Promise<void> {
    return this.data.update(version, goal, situation, list => list
      .map(k => k.id === id ? { ...k, failed: k.failed + 1 } : k)
      .filter(k => k.id !== id || k.failed < 2 || k.failed * 3 <= k.shown))
  }
}

/** The kept step for this user's screen, when it fits it. */
async function fitting(kept: Kept, request: TourNextRequest, own: Set<string>): Promise<ParsedStep | null> {
  if (kept.done && kept.screen !== await hash(screenOf(request))) return null
  const wording = kept.wordings.find(x => x.borrowed.every(w => has(own, w)))
  if (!wording) return null
  let target: string | null = null
  if (kept.name !== null) {
    const found = request.screen.elements.filter(e => sameTarget(kept, e))
    if (found.length !== 1) return null
    target = found[0].id
  }
  return { target, text: wording.text, waitFor: kept.waitFor, done: kept.done, inventedTarget: false }
}

/** The wordings with the least of one user's own words come first: they fit the most others. */
function merge(known: Wording[], added: Wording[]): Wording[] {
  const key = (w: Wording) => [...w.borrowed].sort().join(' ')
  return [...known, ...added.filter(w => !known.some(x => key(x) === key(w)))].sort((a, b) => a.borrowed.length - b.borrowed.length).slice(0, MAX_WORDINGS)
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
