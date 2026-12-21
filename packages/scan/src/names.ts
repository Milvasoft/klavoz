/** What kind of place a suggested name is for: the prefix follows the skill's naming (nav-contacts, settings-tab-data). */
export type PlaceKind = 'nav' | 'tab' | 'action'

const LETTERS: Record<string, string> = { ı: 'i', İ: 'i', ß: 'ss', æ: 'ae', ø: 'o', œ: 'oe', đ: 'd', ł: 'l' }

/** Words that say nothing about a control. */
const FILLER = new Set(['a', 'an', 'the', 'of', 'to', 'for', 'and', 'or', 'my', 'your', 'our', 'me', 'bir', 've', 'ile', 'için'])

/** kebab-case ASCII words, at most `max` of them: "Ödeme Ayarları" → odeme-ayarlari. */
export function slug(text: string, max = 4): string {
  const ascii = text
    .replace(/[ıİßæøœđł]/g, c => LETTERS[c] ?? c)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const words = ascii.split(/[^a-z0-9]+/).filter(Boolean)
  const useful = words.filter(w => !FILLER.has(w))
  return (useful.length ? useful : words).slice(0, max).join('-')
}

/** The static words of a route: /projects/:id/settings → projects-settings; / → home. */
export function pageSlug(route: string | undefined): string {
  const parts = (route ?? '').split(/[/#]+/).filter(p => p && !p.startsWith(':'))
  return parts.length ? slug(parts.slice(-2).join(' '), 3) : 'home'
}

/** contacts → contact, categories → category; good enough for English route names. */
export function singular(word: string): string {
  if (/ies$/.test(word)) return word.slice(0, -3) + 'y'
  if (/(ss|us|is)$/.test(word)) return word
  if (/(ch|sh|x)es$/.test(word)) return word.slice(0, -2)
  return word.endsWith('s') ? word.slice(0, -1) : word
}

/**
 * A data-tour name for a control that has none. Navigation: nav-<label>. A tab: <page>-tab-<label>. An action:
 * <page>-<label>, and when the label names the page's own thing ("New contact" on /contacts) that word goes first:
 * contact-new.
 */
export function suggestName(label: string, kind: PlaceKind, route?: string): string {
  const own = slug(label) || 'control'
  if (kind === 'nav') return `nav-${own}`
  const page = route === undefined ? '' : pageSlug(route)
  if (kind === 'tab') return page ? `${page}-tab-${own}` : `tab-${own}`
  if (!page) return own
  const words = own.split('-')
  const thing = singular(page.split('-').pop()!)
  const at = words.findIndex(w => w === thing || singular(w) === thing)
  if (at >= 0 && words.length > 1) return [thing, ...words.filter((_, i) => i !== at)].join('-')
  return own.startsWith(`${page}-`) || own === page ? own : `${page}-${own}`
}

/** The name, or the name with a number when it is taken. Adds the result to `taken`. */
export function uniqueName(name: string, taken: Set<string>): string {
  let result = name
  for (let n = 2; taken.has(result); n++) result = `${name}-${n}`
  taken.add(result)
  return result
}

/**
 * A first guess at "does", marked TODO: the scanner sees labels and headings, not what a feature is for. The words a
 * user would ask with have to come from a person.
 */
export function guessDoes(input: { label: string; kind: PlaceKind; page?: string; via?: string[]; target?: string; hint?: string }): string {
  if (input.hint) return `TODO: check. ${input.hint}`
  if (input.kind === 'nav') return `TODO: describe. Opens ${input.target && input.target !== input.label ? `"${input.target}"` : `the ${input.label} page`}`
  const where = [input.page, ...(input.via ?? [])].filter(Boolean).join(' > ')
  if (input.kind === 'tab') return `TODO: describe. Tab "${input.label}"${where ? ` on ${where}` : ''}`
  return `TODO: describe. "${input.label}"${where ? ` on ${where}` : ''}`
}
