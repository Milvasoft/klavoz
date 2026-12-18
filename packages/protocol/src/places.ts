import type { AppKnowledge, AppPlace } from './types.js'

/** Most places a prompt lists; a bigger map is cut to what fits the goal. */
export const MAX_PLACES = 150

const words = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2)

/**
 * The places to tell the model about. A map that fits goes whole: the goal may be in another language than the labels,
 * so only the model can match them. From a bigger one, places that share words with the goal come first.
 */
export function placesFor(places: AppPlace[] | undefined, goal = '', max = MAX_PLACES): AppPlace[] {
  if (!places || places.length <= max) return places ?? []
  const wanted = words(goal)
  const score = (p: AppPlace) => {
    const own = words(`${p.label} ${p.does ?? ''} ${p.tour}`)
    return wanted.filter(w => own.some(o => o.startsWith(w) || w.startsWith(o))).length
  }
  const best = places.map((p, i) => ({ p, i, s: score(p) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max).map(x => x.p)
  // The way to a chosen place is of use only with the names of the tags on it.
  const kept = new Set(best.map(p => p.tour))
  const onTheWay = new Set(best.flatMap(p => p.open ?? []))
  return [...best, ...places.filter(p => onTheWay.has(p.tour) && !kept.has(p.tour))]
}

const short = (value: string | undefined, length: number) => {
  const v = (value ?? '').replace(/\s+/g, ' ').trim()
  return v.length > length ? v.slice(0, length) : v
}

/** The map as the model reads it; empty without places. */
export function placesText(knowledge: AppKnowledge | null | undefined, goal = '', max = MAX_PLACES): string {
  const all = knowledge?.places ?? []
  const label = new Map(all.map(p => [p.tour, p.label]))
  const lines = placesFor(all, goal, max).map(p => {
    const parts = [short(p.tour, 60), short(p.label, 80)]
    if (p.route) parts.push(`page ${short(p.route, 120)}`)
    if (p.open?.length) parts.push(`open ${p.open.slice(0, 6).map(t => `${short(label.get(t), 40) || t} (${short(t, 60)})`).join(' > ')}`)
    if (p.does) parts.push(short(p.does, 200))
    if (p.needs) parts.push(`needs: ${short(p.needs, 120)}`)
    return parts.join(' | ')
  })
  return lines.length ? `<places>\n${lines.join('\n')}\n</places>` : ''
}

/** Reads a map file: a list of places, or { "places": [...] }. Throws with the first thing that is wrong. */
export function parsePlaces(value: unknown): AppPlace[] {
  const list = Array.isArray(value) ? value : (value as { places?: unknown } | null)?.places
  if (!Array.isArray(list)) throw new Error('the map must be a list of places or { "places": [...] }')
  const seen = new Set<string>()
  return list.map((p: Record<string, unknown>, i) => {
    const at = `place ${i + 1}${typeof p?.tour === 'string' ? ` (${p.tour})` : ''}`
    if (!p || typeof p !== 'object') throw new Error(`${at} is not an object`)
    for (const key of ['tour', 'label']) if (typeof p[key] !== 'string' || !(p[key] as string).trim()) throw new Error(`${at} has no "${key}"`)
    for (const key of ['route', 'does', 'needs']) if (p[key] !== undefined && typeof p[key] !== 'string') throw new Error(`${at}: "${key}" must be text`)
    if (p.open !== undefined && !(Array.isArray(p.open) && p.open.every(t => typeof t === 'string'))) throw new Error(`${at}: "open" must be a list of tags`)
    if (seen.has(p.tour as string)) throw new Error(`${at} is in the map twice`)
    seen.add(p.tour as string)
    return p as unknown as AppPlace
  })
}
