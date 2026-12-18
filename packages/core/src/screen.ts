/**
 * Reads the screen for the tour: the elements the user can use now, each with an id for this read, and a short summary
 * of the page. In tagged mode only elements with a data-tour name (and the controls inside a data-tour-scope) are listed;
 * in untagged mode every visible control of the content area and the navigation links are, named by role, label and
 * text. Klavoz's own UI is left out. Personal data in labels is masked, and field values never leave the browser.
 */
import { maskPersonal, MAX_ELEMENTS, type Screen, type ScreenElement } from '@klavoz/protocol'

const CONTROLS = [
  'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary',
  '[role=button]', '[role=link]', '[role=option]', '[role=tab]', '[role=menuitem]', '[role=checkbox]', '[role=switch]',
  '[role=radio]', '[role=combobox]', '[contenteditable=true]', '[contenteditable=""]'
].join(',')
/** Klavoz's own UI (tour layer, launcher, React chat) carries this attribute. */
export const OWN_UI = '[data-klavoz-ui]'
// Only modal dialogs block the page; a side panel with role=dialog does not.
const DIALOGS = '[aria-modal=true], [role=alertdialog], dialog[open]'
const MAIN = 'main, [role=main]'
const NAV_LINKS = 'nav a[href], [role=navigation] a[href]'
/** Untagged mode lists fewer elements: every control of a page would drown the model. */
export const MAX_UNTAGGED = 60

export interface ReadScreenOptions {
  /** Extra selector to skip. */
  ignore?: string
  /** What still blocks the goal, already flattened. */
  requirements?: string[]
  /** Replaces the visibility check (tests, unusual layouts). */
  isVisible?: (el: Element) => boolean
}

export interface ScreenRead {
  screen: Screen
  /** The mode used for this read (auto resolved). */
  mode: 'tagged' | 'untagged'
  /** Element id of this read → the element, to point at. */
  map: Map<string, Element>
  /** Time spent reading, in ms. */
  ms: number
}

const clean = (text: string | null | undefined, length = 80) =>
  maskPersonal((text ?? '').replace(/\s+/g, ' ').trim()).slice(0, length)

/**
 * A layout engine that reports 0×0 for everything (happy-dom, jsdom) cannot say what is visible by size: only styles
 * are checked there. A real browser always gives the body a width.
 */
const hasLayout = () => {
  const r = document.body?.getBoundingClientRect()
  return !!r && (r.width > 0 || r.height > 0)
}

function defaultVisible(layout: boolean) {
  return (el: Element): boolean => {
    if (layout) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return false
      if (rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) return false
    }
    for (let node: Element | null = el; node; node = node.parentElement) {
      if ((node as HTMLElement).hidden) return false
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || (node === el && style.visibility === 'hidden')) return false
      const opacity = style.opacity === '' ? 1 : Number(style.opacity)
      if (opacity <= 0.05) return false
      // With a real layout the size check above already covers ancestors; one level is enough.
      if (layout) break
    }
    return true
  }
}

const roleOf = (el: Element): string => {
  const role = el.getAttribute('role')
  if (role) return role
  const tag = el.tagName.toLowerCase()
  if (tag === 'a') return 'link'
  if (tag === 'input') return `input:${(el as HTMLInputElement).type || 'text'}`
  if (tag === 'summary') return 'button'
  if (tag === 'select') return 'combobox'
  return tag
}

const cssEscape = (v: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v.replace(/["\\]/g, '\\$&'))

const textOf = (el: Element) => (el as HTMLElement).innerText ?? el.textContent ?? ''

/** A wrapping label's own text, without its controls: a select's options or a textarea's text are the user's data. */
const labelText = (label: Element): string => {
  const copy = label.cloneNode(true) as Element
  copy.querySelectorAll('input, select, textarea, [contenteditable]').forEach(c => c.remove())
  return copy.textContent ?? ''
}

const labelOf = (el: Element): string => {
  const aria = el.getAttribute('aria-label')
  const labelledBy = el.getAttribute('aria-labelledby')
  const byId = labelledBy ? labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ') : ''
  const forLabel = el.id ? document.querySelector(`label[for="${cssEscape(el.id)}"]`)?.textContent : ''
  const wrapping = el.closest('label')
  const isField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.matches('[contenteditable=true], [contenteditable=""]')
  // A field's value is the user's own text: only its placeholder and label are read. A select's options are not read.
  const text = isField ? '' : textOf(el)
  const wrapText = isField && wrapping ? labelText(wrapping) : ''
  const parts = [aria, byId, forLabel, wrapText, text, el.getAttribute('title')].map(p => clean(p, 80)).filter(Boolean)
  return [...new Set(parts)].join(' · ').slice(0, 120)
}

/**
 * The label with the fill state. A placeholder is named as one and only while it shows: next to "filled", a placeholder
 * such as "0" reads as the field's value.
 */
const withFill = (el: Element, label: string): string => {
  const fill = fillState(el)
  const placeholder = clean(el.getAttribute('placeholder'), 80)
  if (!fill) return label || placeholder
  // A field that only a placeholder names keeps it as its name.
  const name = label || placeholder
  const hint = label && placeholder && placeholder !== label && fill === 'empty' ? `, placeholder "${placeholder}"` : ''
  return `${name ? `${name} ` : ''}(${fill}${hint})`
}

/** Whether a field holds something, never what. */
const fillState = (el: Element): string | null => {
  if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]), textarea')) {
    return (el as HTMLInputElement).value ? 'filled' : 'empty'
  }
  if (el.matches('input[type=checkbox], input[type=radio]')) return (el as HTMLInputElement).checked ? 'checked' : 'unchecked'
  if (el.matches('select')) return (el as HTMLSelectElement).value ? 'filled' : 'empty'
  if (el.matches('[contenteditable=true], [contenteditable=""]')) return el.textContent?.trim() ? 'filled' : 'empty'
  return null
}

/** Reads the screen. auto uses tagged when the page has any data-tour mark, else untagged. */
export function readScreen(mode: 'tagged' | 'untagged' | 'auto', options: ReadScreenOptions = {}): ScreenRead {
  const started = performance.now()
  const excluded = options.ignore ? `${OWN_UI}, ${options.ignore}` : OWN_UI
  const isVisible = options.isVisible ?? defaultVisible(hasLayout())
  const usable = (el: Element) => !el.closest(excluded) && isVisible(el)

  const resolved: 'tagged' | 'untagged' = mode === 'auto'
    ? ([...document.querySelectorAll('[data-tour]')].some(el => !el.closest(excluded)) ? 'tagged' : 'untagged')
    : mode

  // The dialog in front, if one is open: everything behind it cannot be used until it is closed or answered.
  const dialogs = [...document.querySelectorAll(DIALOGS)].filter(d => !d.parentElement?.closest(DIALOGS) && usable(d))
  const dialog = dialogs[dialogs.length - 1] ?? null
  const within = (el: Element) => !dialog || dialog.contains(el)

  const seen = new Set<Element>()
  const found: Element[] = []
  const add = (el: Element) => {
    if (seen.has(el) || !within(el) || !usable(el)) return
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return
    seen.add(el)
    found.push(el)
  }
  const controlsOf = (scope: Element) => (scope.matches(CONTROLS) ? [scope] : [...scope.querySelectorAll(CONTROLS)])

  if (resolved === 'untagged') {
    // No help from tags: every control of the content area (the page when it has no main) and the navigation links.
    let scopes = dialog ? [dialog] : [...document.querySelectorAll(`${MAIN}, ${NAV_LINKS}`)]
    if (!dialog && !document.querySelector(MAIN)) scopes = [document.body]
    scopes.forEach(scope => controlsOf(scope).forEach(add))
  } else {
    document.querySelectorAll('[data-tour]').forEach(add)
    // A tour scope (a form's fields, say) lists its controls without a tag of their own.
    document.querySelectorAll('[data-tour-scope]').forEach(scope => within(scope) && scope.querySelectorAll(CONTROLS).forEach(add))
    // A dialog's own buttons are rarely tagged: they are listed as they are, so the dialog can be answered.
    if (dialog) dialog.querySelectorAll(CONTROLS).forEach(add)
  }

  const map = new Map<string, Element>()
  const elements: ScreenElement[] = []
  const limit = resolved === 'untagged' ? MAX_UNTAGGED : MAX_ELEMENTS
  for (const el of found) {
    if (elements.length >= limit) break
    const label = withFill(el, labelOf(el))
    const scope = el.closest('[data-tour-scope]')
    const tour = el.getAttribute('data-tour') || (scope ? `${scope.getAttribute('data-tour-scope')}.field` : null)
    if (!label && !tour) continue
    const id = `e${elements.length + 1}`
    map.set(id, el)
    elements.push({ id, role: roleOf(el), label, tour: resolved === 'tagged' ? tour : null })
  }

  const screen: Screen = {
    route: routeOf(),
    title: clean(document.title, 120),
    state: stateOf(dialog, usable),
    unmet: (options.requirements ?? []).map(r => clean(r, 160)).filter(Boolean).slice(0, 10),
    elements
  }
  return { screen, mode: resolved, map, ms: Math.round(performance.now() - started) }
}

/** The route as the model sees it: the path, plus the hash of a hash router. Query strings are left out (tokens). */
export function routeOf(): string {
  const hash = location.hash.startsWith('#/') ? location.hash.split('?')[0] : ''
  return maskPersonal(location.pathname + hash)
}

function stateOf(dialog: Element | null, usable: (el: Element) => boolean): string {
  const parts: string[] = []
  if (dialog) {
    const describedBy = dialog.getAttribute('aria-describedby')
    const title = dialog.getAttribute('aria-label') || dialog.querySelector('h1, h2, h3, [role=heading]')?.textContent
    const body = (describedBy && document.getElementById(describedBy)?.textContent) || dialog.querySelector('p')?.textContent
    parts.push(`BLOCKING dialog in front: ${clean(title, 60) || 'untitled'}${body ? ` - ${clean(body, 200)}` : ''}. Only its controls are listed; it must be closed or answered first`)
  }
  // Marks a page sets for the tour, such as "contact-saved" or unsaved changes.
  document.querySelectorAll('[data-tour-state]').forEach(s => {
    if (!usable(s)) return
    const text = clean(s.textContent, 60)
    parts.push(text ? `${s.getAttribute('data-tour-state')}: ${text}` : `${s.getAttribute('data-tour-state')}`)
  })
  const root = document.querySelector(MAIN) ? MAIN.split(', ').map(m => `${m} h1, ${m} h2`).join(', ') : 'h1, h2'
  const headings = [...document.querySelectorAll(root)].filter(usable).slice(0, 3).map(h => clean(h.textContent, 60)).filter(Boolean)
  if (headings.length) parts.push(`headings: ${headings.join(' / ')}`)
  const alerts = [...document.querySelectorAll('[role=alert]')].filter(usable).slice(0, 2).map(a => clean(a.textContent, 100)).filter(Boolean)
  if (alerts.length) parts.push(`messages: ${alerts.join(' / ')}`)
  return parts.join('; ')
}
