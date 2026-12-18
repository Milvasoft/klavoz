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
/** A dialog that stays in the page while it is closed usually says so. */
const CLOSED = '[aria-hidden=true], [inert]'
const MAIN = 'main, [role=main]'
// Icon fonts write the icon's name as text ("add", "delete"): it is not part of a label.
const DECORATION = '[aria-hidden=true], svg, style, script, template, [class*=material-symbols], [class*=material-icons]'
// What the page tells the user: alerts, passing messages and the errors of a form, with or without ARIA marks.
const MESSAGES = ['[role=alert]', '[role=status]', ...['toast', 'Toast', 'snackbar', 'Snackbar', 'error', 'Error', 'invalid', 'Invalid'].map(c => `[class*=${c}]`)].join(', ')
const NAV_LINKS = 'nav a[href], [role=navigation] a[href]'
/** Most untagged elements outside the window: a long page would push out what the user sees. */
const MAX_BELOW = 20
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

/** Above or below the window: the user has to scroll to it. */
const outside = (el: Element): boolean => {
  const r = el.getBoundingClientRect()
  return r.bottom < 0 || r.top >= window.innerHeight || (r.bottom === 0 && r.height > 0)
}

/** Whether scrolling brings an element outside the window into it: a long page, or a menu with more than fits. */
function canScrollTo(el: Element): boolean {
  const rect = el.getBoundingClientRect()
  for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const { overflowY, position } = styleOf(n)
    if (/auto|scroll/.test(overflowY) && n.scrollHeight > n.clientHeight + 1) {
      const top = rect.top - n.getBoundingClientRect().top + n.scrollTop
      return top > -1 && top < n.scrollHeight && !outside(n)
    }
    if (position === 'fixed') return false
  }
  const top = rect.top + window.scrollY
  return top > -1 && top < document.documentElement.scrollHeight
}

function defaultVisible(layout: boolean) {
  // Without the scrollbar: a closed drawer waits right at the edge of the page.
  const width = document.documentElement.clientWidth || window.innerWidth
  // Tools that show on hover wait in a see-through box: its opacity counts for everything in it.
  const opaque = new Map<Element, boolean>()
  const shows = (el: Element | null): boolean => {
    if (!el) return true
    let result = opaque.get(el)
    if (result === undefined) {
      const { opacity } = window.getComputedStyle(el)
      result = (opacity === '' || Number(opacity) > 0.05) && shows(el.parentElement)
      opaque.set(el, result)
    }
    return result
  }
  return (el: Element): boolean => {
    if (layout) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return false
      if (rect.right < 2 || rect.left > width - 2 || (outside(el) && !canScrollTo(el))) return false
    }
    for (let node: Element | null = el; node; node = node.parentElement) {
      if ((node as HTMLElement).hidden) return false
      const style = window.getComputedStyle(node)
      if (style.display === 'none' || (node === el && style.visibility === 'hidden')) return false
      // With a real layout the size check above already covers ancestors; one level is enough.
      if (layout) break
    }
    return shows(el)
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

/** The text a person reads: without icon names, with a space between the pieces. */
const textOf = (el: Element): string => {
  if (!el.querySelector(DECORATION)) return (el as HTMLElement).innerText ?? el.textContent ?? ''
  const parts: string[] = []
  const walk = (node: Node) => node.childNodes.forEach(c => {
    if (c.nodeType === 3) parts.push(c.textContent ?? '')
    else if (c instanceof Element && !c.matches(DECORATION)) walk(c)
  })
  walk(el)
  return parts.join(' ')
}

/** A wrapping label's own text, without its controls: a select's options or a textarea's text are the user's data. */
const labelText = (label: Element): string => {
  const copy = label.cloneNode(true) as Element
  copy.querySelectorAll('input, select, textarea, [contenteditable]').forEach(c => c.remove())
  return textOf(copy)
}

const FIELDS = 'input:not([type=hidden]), select, textarea, [contenteditable=true], [contenteditable=""]'

/** The label drawn beside a field that the app did not tie to it: the only one in the smallest box that holds this field alone. */
const nearLabel = (el: Element): string => {
  for (let n = el.parentElement, up = 0; n && up < 4; n = n.parentElement, up++) {
    if (n.querySelectorAll(FIELDS).length > 1) return ''
    const labels = [...n.querySelectorAll('label, legend')].filter(l => !l.contains(el))
    if (labels.length) return labels.length === 1 ? labelText(labels[0]) : ''
  }
  return ''
}

const labelOf = (el: Element): string => {
  const aria = el.getAttribute('aria-label')
  const labelledBy = el.getAttribute('aria-labelledby')
  const byId = labelledBy ? labelledBy.split(/\s+/).map(id => { const by = document.getElementById(id); return by ? textOf(by) : '' }).join(' ') : ''
  const labelFor = el.id ? document.querySelector(`label[for="${cssEscape(el.id)}"]`) : null
  const forLabel = labelFor ? labelText(labelFor) : ''
  const wrapping = el.closest('label')
  const isField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.matches('[contenteditable=true], [contenteditable=""]')
  // A field's value is the user's own text: only its placeholder and label are read. A select's options are not read.
  const text = isField ? '' : textOf(el)
  const wrapText = isField && wrapping ? labelText(wrapping) : ''
  const parts = [aria, byId, forLabel, wrapText, text, el.getAttribute('title')].map(p => clean(p, 80)).filter(Boolean)
  if (!parts.length && isField) return clean(nearLabel(el), 80)
  return [...new Set(parts)].join(' · ').slice(0, 120)
}

/**
 * The label with the fill state. A placeholder is named as one and only while it shows: next to "filled", a placeholder
 * such as "0" reads as the field's value.
 */
const withFill = (el: Element, label: string): string => {
  const fill = fillState(el)
  const placeholder = clean(el.getAttribute('placeholder'), 80)
  if (!fill) return label || placeholder ? `${label || placeholder}${toggleState(el)}` : ''
  // A field that only a placeholder names keeps it as its name.
  const name = label || placeholder
  const hint = label && placeholder && placeholder !== label && fill === 'empty' ? `, placeholder "${placeholder}"` : ''
  const invalid = el.getAttribute('aria-invalid') === 'true' ? ', invalid' : ''
  return `${name ? `${name} ` : ''}(${fill}${hint}${invalid})`
}

/**
 * What a toggle, tab or menu button says about itself: the user's choice, which the label alone does not show. Apps that
 * leave out the ARIA state usually still name it in a class.
 */
const toggleState = (el: Element): string => {
  const is = (name: string, value = 'true') => el.getAttribute(name) === value
  if (is('aria-pressed') || is('aria-selected') || (is('aria-checked') && !el.matches('input'))) return ' (selected)'
  if (is('aria-pressed', 'false') || (is('aria-checked', 'false') && !el.matches('input'))) return ' (not selected)'
  if (['selected', 'is-selected', 'active', 'is-active', 'checked', 'is-checked'].some(c => el.classList.contains(c))) return ' (selected)'
  return is('aria-expanded') ? ' (open)' : ''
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

const styleOf = (el: Element) => window.getComputedStyle(el)
const floats = (el: Element) => ['fixed', 'absolute'].includes(styleOf(el).position)

/** Whether a background lets the page show through, as the shade behind a dialog does. */
const isShade = (el: Element): boolean => {
  const style = styleOf(el)
  if (style.backdropFilter && style.backdropFilter !== 'none') return true
  const alpha = /^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+%?)\)$/.exec(style.backgroundColor)
  if (!alpha) return false
  const value = parseFloat(alpha[1] ?? alpha[2])
  return value > 0 && value < (alpha[2]?.endsWith('%') ? 100 : 1)
}

/**
 * A dialog the app did not mark as one: a shade covers the whole window, so nothing behind it can be used. Found by
 * what lies on top at the window's corners. The dialog is in the shade, or drawn over it as a separate element.
 */
function unmarkedDialog(excluded: string): Element | null {
  if (typeof document.elementsFromPoint !== 'function') return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  const top = (x: number, y: number) => document.elementsFromPoint(x, y).find(e => !e.closest(excluded)) ?? null
  const layerOf = (el: Element | null): Element | null => {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const r = n.getBoundingClientRect()
      if (r.width >= vw * 0.95 && r.height >= vh * 0.95 && floats(n)) return n.querySelector(MAIN) || !isShade(n) ? null : n
    }
    return null
  }
  const votes = new Map<Element, number>()
  for (const [x, y] of [[4, 4], [vw - 4, 4], [4, vh - 4], [vw - 4, vh - 4]]) {
    const layer = layerOf(top(x, y))
    if (layer) votes.set(layer, (votes.get(layer) ?? 0) + 1)
  }
  // Three corners of four: a drawer or a passing message may take one.
  const shade = [...votes].find(([, n]) => n >= 3)?.[0]
  if (!shade) return null
  if (shade.querySelector(CONTROLS)) return shade
  for (let n = top(vw / 2, vh / 2); n && n !== document.body; n = n.parentElement) {
    if (floats(n) && !n.contains(shade) && n.querySelector(CONTROLS)) return n
  }
  return null
}

/**
 * Whether something else lies over the element, so a click would not reach it. An element scrolled out of its box is not
 * covered (the tour scrolls to it), and a passing message covers nothing for long.
 */
function isCovered(el: Element, excluded: string): boolean {
  if (typeof document.elementsFromPoint !== 'function') return false
  const r = el.getBoundingClientRect()
  const y = r.top + r.height / 2
  const inset = Math.min(8, r.width / 4)
  let hits = 0
  for (const x of [r.left + r.width / 2, r.left + inset, r.right - inset]) {
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false
    const hit = document.elementsFromPoint(x, y).find(e => !e.closest(excluded))
    // The element's own wrapper may draw over it (a styled checkbox, a floating label).
    if (!hit || el.contains(hit) || hit.contains(el) || el.parentElement?.contains(hit) || hit.closest('label')?.contains(el) || hit.closest(MESSAGES)) return false
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const style = styleOf(n)
      if (!/auto|scroll|hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) continue
      const box = n.getBoundingClientRect()
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false
    }
    hits++
  }
  return hits === 3
}

/** Open menus, date pickers and lists that the app draws at the end of the page, outside its content area. */
function popups(dialog: Element | null): Element[] {
  return [...document.body.children].filter(c => {
    if (c === dialog || c.contains(dialog) || c.querySelector(`${MAIN}, nav, [role=navigation]`) || c.matches(MAIN)) return false
    const control = c.querySelector(CONTROLS)
    for (let n: Element | null = control; n && n !== document.body; n = n.parentElement) if (floats(n)) return true
    return false
  })
}

/**
 * Reads the screen. auto lists the tagged elements first and then every other control: an app is rarely tagged whole,
 * and a page whose menu alone has tags would otherwise look empty.
 */
export function readScreen(mode: 'tagged' | 'untagged' | 'auto', options: ReadScreenOptions = {}): ScreenRead {
  const started = performance.now()
  const excluded = options.ignore ? `${OWN_UI}, ${options.ignore}` : OWN_UI
  const isVisible = options.isVisible ?? defaultVisible(hasLayout())
  const usable = (el: Element) => !el.closest(excluded) && !el.closest('[inert]') && isVisible(el)

  const resolved: 'tagged' | 'untagged' = mode === 'auto'
    ? ([...document.querySelectorAll('[data-tour]')].some(el => !el.closest(excluded)) ? 'tagged' : 'untagged')
    : mode

  // The dialog in front, if one is open: everything behind it cannot be used until it is closed or answered.
  const dialogs = [...document.querySelectorAll(DIALOGS)].filter(d => !d.parentElement?.closest(DIALOGS) && !d.closest(CLOSED) && usable(d))
  const dialog = dialogs[dialogs.length - 1] ?? unmarkedDialog(excluded)
  const hasMain = !!document.querySelector(MAIN)
  const over = dialog || hasMain ? popups(dialog) : []
  const within = (el: Element) => !dialog || dialog.contains(el) || over.some(p => p.contains(el))

  const seen = new Set<Element>()
  const found: Element[] = []
  // A styled switch or upload hides its real input; the user clicks the label drawn in its place.
  const stands = new Map<Element, Element>()
  const standIn = (el: Element): Element | null => {
    if (!el.matches('input[type=checkbox], input[type=radio], input[type=file]') || isVisible(el)) return null
    const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${cssEscape(el.id)}"]`) : null)
    return label && within(label) && usable(label) && !isCovered(label, excluded) ? label : null
  }
  const add = (el: Element) => {
    if (seen.has(el)) return
    const label = standIn(el)
    if (label) {
      if (seen.has(label) || (el as HTMLInputElement).disabled) return
      seen.add(el)
      stands.set(el, label)
      found.push(el)
      return
    }
    if (!within(el) || !usable(el) || isCovered(el, excluded)) return
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return
    seen.add(el)
    found.push(el)
  }
  const controlsOf = (scope: Element) => (scope.matches(CONTROLS) ? [scope] : [...scope.querySelectorAll(CONTROLS)])

  if (resolved === 'tagged') {
    document.querySelectorAll('[data-tour]').forEach(add)
    // A tour scope (a form's fields, say) lists its controls without a tag of their own.
    document.querySelectorAll('[data-tour-scope]').forEach(scope => within(scope) && scope.querySelectorAll(CONTROLS).forEach(add))
    // A dialog's own buttons are rarely tagged: they are listed as they are, so the dialog can be answered.
    if (dialog) [...over, dialog].forEach(scope => scope.querySelectorAll(CONTROLS).forEach(add))
  }
  const tagged = found.length
  if (mode !== 'tagged') {
    // No help from tags: every control of the content area (the page when it has no main) and the navigation links.
    let scopes = dialog ? [dialog] : [...document.querySelectorAll(`${MAIN}, ${NAV_LINKS}`)]
    if (!dialog && !hasMain) scopes = [document.body]
    // What is open on top comes first: it is what the user is busy with.
    scopes = [...over, ...scopes]
    scopes.forEach(scope => controlsOf(scope).forEach(add))
  }

  const map = new Map<string, Element>()
  const elements: ScreenElement[] = []
  const limit = mode === 'tagged' ? MAX_ELEMENTS : Math.min(MAX_ELEMENTS, tagged + MAX_UNTAGGED)
  // While a list, menu or date picker is open, a click anywhere else only closes it: its choices are all there is to use.
  const panels = new Set<Element>(over)
  for (const el of found) {
    if (!/^(option|menuitem|menuitemcheckbox|menuitemradio)$/.test(el.getAttribute('role') ?? '')) continue
    let box = el.closest('[role=listbox], [role=menu]') ?? el
    for (let n: Element | null = box; n && n !== document.body; n = n.parentElement) if (floats(n)) { box = n; break }
    panels.add(box)
  }
  const inPanel = (el: Element) => [...panels].some(p => p.contains(el))
  const opener = found.some(inPanel)
    ? found.find(el => !el.matches('input, textarea') && el.getAttribute('aria-expanded') === 'true' && /^(listbox|menu|true|dialog|grid|tree)$/.test(el.getAttribute('aria-haspopup') ?? '')) ?? null
    : null
  // What is in the window comes first. Outside it, one row action stands for those of the other rows.
  const names = new Set<string>()
  const below: Element[] = []
  const order = (list: Element[], most: number): Element[] => list.filter(el => {
    if (opener && !inPanel(el)) return false
    const tour = el.getAttribute('data-tour')
    if (!outside(stands.get(el) ?? el)) { if (tour) names.add(tour); return true }
    if (below.length < most && !(tour && names.has(tour))) { if (tour) names.add(tour); below.push(el) }
    return false
  }).concat(below.splice(0))
  const listed = [...order(found.slice(0, tagged), MAX_ELEMENTS), ...order(found.slice(tagged), MAX_BELOW)]
  for (const el of listed) {
    if (elements.length >= limit) break
    const label = withFill(el, labelOf(el))
    const scope = el.closest('[data-tour-scope]')
    const tour = el.getAttribute('data-tour') || (scope ? `${scope.getAttribute('data-tour-scope')}.field` : null)
    if (!label && !tour) continue
    const id = `e${elements.length + 1}`
    map.set(id, stands.get(el) ?? el)
    elements.push({ id, role: roleOf(el), label, tour: resolved === 'tagged' ? tour : null })
  }

  const screen: Screen = {
    route: routeOf(),
    title: clean(document.title, 120),
    state: stateOf(dialog, opener, el => usable(el) && !outside(el)),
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

function stateOf(dialog: Element | null, opener: Element | null, usable: (el: Element) => boolean): string {
  const parts: string[] = []
  const read = (el: Element | null) => (el ? textOf(el) : '')
  if (dialog) {
    const describedBy = dialog.getAttribute('aria-describedby')
    const title = dialog.getAttribute('aria-label') || read(dialog.querySelector('h1, h2, h3, [role=heading]'))
    const body = (describedBy && read(document.getElementById(describedBy))) || read(dialog.querySelector('p'))
    parts.push(`BLOCKING dialog in front: ${clean(title, 60) || 'untitled'}${body ? ` - ${clean(body, 200)}` : ''}. Only its controls are listed; it must be closed or answered first`)
  }
  if (opener) parts.push(`open in front, to choose from: ${clean(labelOf(opener), 80) || 'a list'}. Only its choices are listed`)
  // Marks a page sets for the tour, such as "contact-saved" or unsaved changes.
  document.querySelectorAll('[data-tour-state]').forEach(s => {
    if (!usable(s)) return
    const text = clean(s.textContent, 60)
    parts.push(text ? `${s.getAttribute('data-tour-state')}: ${text}` : `${s.getAttribute('data-tour-state')}`)
  })
  const root = document.querySelector(MAIN) ? MAIN.split(', ').map(m => `${m} h1, ${m} h2`).join(', ') : 'h1, h2'
  const headings = [...document.querySelectorAll(root)].filter(usable).slice(0, 3).map(h => clean(textOf(h), 60)).filter(Boolean)
  if (headings.length) parts.push(`headings: ${headings.join(' / ')}`)
  // The innermost message counts: a wrapper, such as a whole field marked has-error, holds more than the message.
  const messages = [...document.querySelectorAll(MESSAGES)]
    .filter(m => !m.matches(CONTROLS) && !m.querySelector(`${MESSAGES}, input, select, textarea`) && usable(m))
    .map(m => clean(textOf(m), 160)).filter(Boolean)
  const said = [...new Set(messages)].slice(0, 3)
  if (said.length) parts.push(`messages: ${said.join(' / ')}`)
  return parts.join('; ')
}
