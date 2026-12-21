/**
 * The code that runs inside the scanned page. It reads the visible controls much as Klavoz's own screen reader does
 * (packages/core/src/screen.ts): role, label and data-tour, with field values never read. It is sent to the browser as
 * text, so it must not use anything from outside its own body.
 */

export type ControlKind = 'link' | 'tab' | 'menuitem' | 'button' | 'toggle' | 'field'

export interface PageControl {
  tour: string | null
  role: string
  label: string
  kind: ControlKind
  /** Absolute address of a link. */
  href: string | null
  download: boolean
  inForm: boolean
  submit: boolean
  /** Opens something: a menu, a list, a panel, a details box. */
  opens: boolean
  selected: boolean
  inNav: boolean
  /** In a table row or a list item of a data list: rows need no tag. */
  inRow: boolean
  danger: boolean
  /** title or aria-description: a hint at what it does. */
  hint: string
  /** Index among the controls with the same tour, role and label. */
  nth: number
}

export interface PageRead {
  url: string
  title: string
  headings: string[]
  controls: PageControl[]
}

export type PageAction =
  | { action: 'read' }
  | { action: 'locate'; tour: string | null; role: string; label: string; nth: number }

export interface Located { found: boolean; x?: number; y?: number; clicked?: boolean }

/** Runs in the page. */
export function inPage(arg: PageAction): PageRead | Located {
  const CONTROLS = [
    'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemcheckbox]', '[role=menuitemradio]',
    '[role=checkbox]', '[role=switch]', '[role=radio]', '[role=combobox]', '[contenteditable=true]', '[contenteditable=""]'
  ].join(',')
  const OWN_UI = '[data-klavoz-ui]'
  const DECORATION = '[aria-hidden=true], svg, style, script, template, [class*=material-symbols], [class*=material-icons]'
  const clean = (t: string | null | undefined, n = 80) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const width = document.documentElement.clientWidth || window.innerWidth

  const visible = (el: Element): boolean => {
    if (el.closest(OWN_UI) || el.closest('[inert]') || el.closest('[aria-hidden=true]')) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.right < 2 || r.left > width - 2) return false
    for (let n: Element | null = el; n; n = n.parentElement) {
      const s = getComputedStyle(n)
      if (s.display === 'none' || (n === el && s.visibility === 'hidden') || Number(s.opacity) <= 0.05) return false
    }
    return true
  }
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
  const labelText = (label: Element): string => {
    const copy = label.cloneNode(true) as Element
    copy.querySelectorAll('input, select, textarea, [contenteditable]').forEach(c => c.remove())
    return textOf(copy)
  }
  const isField = (el: Element) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.matches('[contenteditable=true], [contenteditable=""]')
  const labelOf = (el: Element): string => {
    const byId = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map(id => { const b = document.getElementById(id); return b ? textOf(b) : '' }).join(' ')
    const forLabel = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null
    const wrap = el.closest('label')
    const field = isField(el)
    const parts = [el.getAttribute('aria-label'), byId, forLabel ? labelText(forLabel) : '', field && wrap ? labelText(wrap) : '',
      field ? '' : textOf(el)].map(p => clean(p)).filter(Boolean)
    // What it says on the screen; a title or placeholder only when nothing else names it (the title goes to the hint).
    if (!parts.length) parts.push(...[el.getAttribute('title'), field ? el.getAttribute('placeholder') : ''].map(p => clean(p)).filter(Boolean))
    return [...new Set(parts)].join(' · ').slice(0, 120)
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
  const kindOf = (el: Element, role: string): ControlKind => {
    if (role === 'tab') return 'tab'
    if (role.startsWith('menuitem')) return 'menuitem'
    if (role === 'link') return 'link'
    if (/^(input:(checkbox|radio)|checkbox|switch|radio)$/.test(role)) return 'toggle'
    if (role.startsWith('input:') && /^input:(button|submit|reset|image)$/.test(role)) return 'button'
    if (isField(el) || role === 'combobox') return 'field'
    return 'button'
  }

  const all = [...document.querySelectorAll(CONTROLS)].filter(visible)
  const seen = new Map<string, number>()
  const controls: { el: Element; c: PageControl }[] = []
  for (const el of all) {
    const tour = el.getAttribute('data-tour')
    const label = labelOf(el)
    if (!label && !tour) continue
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue
    const role = roleOf(el)
    const kind = kindOf(el, role)
    const form = el.closest('form')
    const type = (el.getAttribute('type') ?? '').toLowerCase()
    const submit = (el.tagName === 'BUTTON' && (type === 'submit' || (!type && !!form))) || (el.tagName === 'INPUT' && (type === 'submit' || type === 'image'))
    const popup = el.getAttribute('aria-haspopup')
    const expanded = el.getAttribute('aria-expanded')
    const opens = (!!popup && popup !== 'false' && expanded !== 'true') || expanded === 'false' ||
      (el.tagName === 'SUMMARY' && !(el.parentElement as HTMLDetailsElement | null)?.open)
    const cls = `${el.getAttribute('class') ?? ''} ${el.getAttribute('data-variant') ?? ''} ${el.getAttribute('data-color') ?? ''}`
    const danger = /\b(danger|destructive|btn-delete|is-danger|text-red|bg-red)\b/i.test(cls) || /^(delete|put|patch|post)$/i.test(el.getAttribute('data-method') ?? '') ||
      el.hasAttribute('data-confirm') || el.hasAttribute('data-turbo-method')
    const key = `${tour}|${role}|${label}`
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    controls.push({ el, c: {
      tour, role, label, kind,
      href: el.tagName === 'A' ? (el as HTMLAnchorElement).href : null,
      download: el.hasAttribute('download'),
      inForm: !!form,
      submit,
      opens,
      selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'page',
      inNav: !!el.closest('nav, [role=navigation], [role=menubar], aside'),
      inRow: !!el.closest('tbody tr, [role=row], [role=gridcell]'),
      danger,
      hint: clean(el.getAttribute('aria-description') ?? (el.getAttribute('title') !== label ? el.getAttribute('title') : ''), 160),
      nth
    } })
  }

  if (arg.action === 'locate') {
    const hit = controls.find(({ c }) => c.tour === arg.tour && c.role === arg.role && c.label === arg.label && c.nth === arg.nth)
      ?? controls.find(({ c }) => (arg.tour ? c.tour === arg.tour : c.role === arg.role && c.label === arg.label))
    if (!hit) return { found: false }
    hit.el.scrollIntoView({ block: 'center', inline: 'center' })
    const r = hit.el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const top = document.elementFromPoint(x, y)
    // Something lies over it: the click would land elsewhere, so it is clicked from the inside.
    if (!top || !(hit.el.contains(top) || top.contains(hit.el))) { (hit.el as HTMLElement).click(); return { found: true, clicked: true } }
    return { found: true, x, y }
  }

  const headings = [...document.querySelectorAll('h1, h2, [role=heading]')].filter(visible).slice(0, 4).map(h => clean(textOf(h), 60)).filter(Boolean)
  return { url: location.href, title: clean(document.title, 120), headings, controls: controls.map(x => x.c) }
}

/** Runs in the page: resolves once nothing has changed in the page for `quiet` ms, or after `max` ms. */
export function settleInPage(arg: { quiet: number; max: number }): Promise<boolean> {
  return new Promise(resolve => {
    const start = Date.now()
    let timer: ReturnType<typeof setTimeout>
    const done = () => { observer.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(true) }
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      if (Date.now() - start > arg.max) return done()
      timer = setTimeout(done, arg.quiet)
    })
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    timer = setTimeout(done, arg.quiet)
    const limit = setTimeout(done, arg.max)
  })
}
