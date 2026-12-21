import type { AppPlace } from '@klavoz/protocol'

export interface MapCheck {
  /** A tour would go wrong. */
  errors: string[]
  /** Worth a look. */
  warnings: string[]
}

/**
 * Checks a map on its own, without the code: every step of an `open` chain is in the map, nothing opens through itself,
 * and each place says what it does. `more` adds errors per place (checkPlaces: is the tag in the code).
 */
export function checkMap(places: AppPlace[], more?: (place: AppPlace) => string[]): MapCheck {
  const errors: string[] = []
  const warnings: string[] = []
  const known = new Set(places.map(p => p.tour))
  for (const p of places) {
    if (more) errors.push(...more(p))
    for (const step of p.open ?? []) if (!known.has(step)) errors.push(`${p.tour}: opens through "${step}", which is not in the map`)
    if (p.open?.includes(p.tour)) errors.push(`${p.tour}: opens through itself`)
    if (!p.does) warnings.push(`${p.tour}: say what it does ("does"); that is how a question finds it`)
  }
  return { errors, warnings }
}
