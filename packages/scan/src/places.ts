/**
 * Turns what the crawl saw into map entries. Pure: the crawl records observations, this decides names, routes and open
 * chains, so it can be tested without a browser.
 */
import type { AppPlace } from '@klavoz/protocol'
import { guessDoes, suggestName, uniqueName, type PlaceKind } from './names.js'
import type { ControlKind } from './page.js'

/** A control as found again: by its tag when it has one, otherwise by role and label. */
export interface Ref { tour: string | null; role: string; label: string }

export interface SeenControl extends Ref {
  kind: ControlKind
  /** For a link: the route pattern it leads to on the same site, or null for another site or no page. */
  to?: string | null
  inNav?: boolean
  inForm?: boolean
  inRow?: boolean
  submit?: boolean
  hint?: string
  /** It was there when the page opened, before any click. */
  atOnce?: boolean
}

/** One control seen on a page, after clicking `clicks` there in order (tabs, menus). */
export interface Observation { route: string; clicks: Ref[]; control: SeenControl }

/** A page the crawl opened: from `parent`, by clicking `via` there (the last one is the link that led here). */
export interface CrawledPage { route: string; heading: string; parent: string | null; via: Ref[] }

/** A map entry; `suggested` means the control has no data-tour yet and `tour` is only a proposed name. */
export interface DraftPlace extends AppPlace { suggested?: true }

export interface BuildResult {
  places: DraftPlace[]
  notes: string[]
  /** What the crawl saw of each place's control, by tour name: the tagger finds it in the code by this. */
  controls: Record<string, SeenControl>
}

/**
 * Whether a control belongs in the map. The skill's rules: navigation, tabs, menus and actions do; a form's fields and its
 * save button do not (the tour sees them once the form is open), nor do the rows of a list or links to other sites.
 */
export function placeable(c: SeenControl): boolean {
  if (c.kind === 'field') return false
  if (c.inRow) return false
  if (c.kind === 'toggle') return !c.inForm
  if (c.submit || (c.inForm && c.kind === 'button')) return false
  if (c.kind === 'link') return !!c.to && !c.to.includes(':id')
  return true
}

export const refKey = (r: Ref) => (r.tour ? `tour:${r.tour}` : `${r.role}|${r.label.toLowerCase()}`)

/**
 * Builds the map. A control seen on (nearly) every page is global: no route, and its open chain only holds the global
 * controls that reveal it. Every other place gets its page's route and the chain that reaches the page (the global link to
 * it, or the way the crawl came) followed by the clicks on the page.
 */
export function buildPlaces(pages: CrawledPage[], seen: Observation[]): BuildResult {
  const notes: string[] = []
  const order = new Map(pages.map((p, i) => [p.route, i]))
  const pageOf = new Map(pages.map(p => [p.route, p]))
  const usable = seen.filter(o => placeable(o.control) && o.clicks.every(c => c.label || c.tour))

  const routesOf = new Map<string, Set<string>>()
  for (const o of seen) {
    const k = refKey(o.control)
    if (!routesOf.has(k)) routesOf.set(k, new Set())
    routesOf.get(k)!.add(o.route)
  }
  // Most pages, not all: a page may show an error or a different layout.
  const threshold = Math.max(2, Math.ceil(pages.length * 0.8))
  const isGlobal = (r: Ref) => pages.length >= 2 && (routesOf.get(refKey(r))?.size ?? 0) >= threshold
  const idOf = (r: Ref, route: string) => (r.tour || isGlobal(r) ? refKey(r) : `${route} ${refKey(r)}`)

  const sorted = [...usable].sort((a, b) => (order.get(a.route) ?? 1e9) - (order.get(b.route) ?? 1e9) || a.clicks.length - b.clicks.length)
  const allGlobal = (o: Observation) => o.clicks.every(isGlobal)
  const reps = new Map<string, Observation>()
  for (const o of sorted) {
    const id = idOf(o.control, o.route)
    const had = reps.get(id)
    // A global place is best reached the same way from every page.
    if (!had || (isGlobal(o.control) && !allGlobal(had) && allGlobal(o))) reps.set(id, o)
  }

  // Names: the app's own tags first, so a suggestion never takes one.
  const names = new Map<string, string>()
  const taken = new Set([...reps.values()].map(o => o.control.tour).filter((t): t is string => !!t))
  const kindOf = (o: Observation): PlaceKind =>
    o.control.kind === 'link' && (isGlobal(o.control) || o.control.inNav) ? 'nav' : o.control.kind === 'tab' ? 'tab' : 'action'
  const noRoute = (o: Observation) => isGlobal(o.control) && allGlobal(o)
  for (const [id, o] of reps) {
    names.set(id, o.control.tour ?? uniqueName(suggestName(o.control.label, kindOf(o), noRoute(o) ? undefined : o.route), taken))
  }

  // The way to each page: a global link to it, or the parent's way and the clicks that led here.
  const globalLink = new Map<string, string>()
  for (const o of sorted) {
    const to = o.control.to
    if (o.control.kind === 'link' && to && !o.clicks.length && isGlobal(o.control) && !globalLink.has(to)) globalLink.set(to, idOf(o.control, o.route))
  }
  const chains = new Map<string, string[] | null>()
  const chainOf = (route: string, depth = 0): string[] | null => {
    if (chains.has(route)) return chains.get(route)!
    let chain: string[] | null
    const page = pageOf.get(route)
    if (globalLink.has(route)) chain = [globalLink.get(route)!]
    else if (!page?.parent || depth > 20) chain = page?.parent ? null : []
    else {
      const via = page.via.map(r => idOf(r, page.parent!))
      const from = isGlobal(page.via[0]) ? [] : chainOf(page.parent, depth + 1)
      chain = from && via.every(id => names.has(id)) ? [...from, ...via] : null
    }
    chains.set(route, chain)
    return chain
  }

  const places: { place: DraftPlace; global: boolean; at: number }[] = []
  const unreachable = new Set<string>()
  let at = 0
  for (const [id, o] of reps) {
    const global = noRoute(o)
    const clicks = o.clicks.map(c => idOf(c, o.route))
    const way = global ? [] : chainOf(o.route)
    if (!way) unreachable.add(o.route)
    const open = [...(way ?? []), ...clicks].filter(i => i !== id).map(i => names.get(i)).filter((n): n is string => !!n)
    const kind = kindOf(o)
    const place: DraftPlace = { tour: names.get(id)!, label: o.control.label }
    if (!global) place.route = o.route
    if (open.length) place.open = open
    place.does = guessDoes({
      label: o.control.label, kind, hint: o.control.hint,
      page: global ? undefined : pageOf.get(o.route)?.heading || o.route,
      via: o.clicks.map(c => c.label),
      target: o.control.to ? pageOf.get(o.control.to)?.heading : undefined
    })
    if (!o.control.tour) place.suggested = true
    places.push({ place, global, at: at++ })
  }
  for (const route of unreachable) notes.push(`${route}: no way there from a page every user starts on (reached through a list row or a page that was not mapped); its places have no full "open" chain`)
  places.sort((a, b) => Number(b.global) - Number(a.global) || a.at - b.at)
  const controls = Object.fromEntries([...reps].map(([id, o]) => [names.get(id)!, { ...o.control, atOnce: !o.clicks.length }]))
  return { places: places.map(p => p.place), notes, controls }
}
