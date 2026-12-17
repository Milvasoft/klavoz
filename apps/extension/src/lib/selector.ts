/**
 * Robust CSS selectors and human labels for elements the owner clicks while recording.
 * Order of preference: stable id, then a stable attribute (data-tour, data-testid, name, aria-label...), then the
 * shortest nth-of-type path that is unique, anchored on the nearest ancestor with a stable id.
 */

/** Things a user can click or type into; a click on a child picks the control it belongs to. */
export const CONTROL_SELECTOR = [
  'a[href]', 'button', 'input', 'select', 'textarea', 'summary', 'label',
  '[role=button]', '[role=link]', '[role=menuitem]', '[role=tab]', '[role=checkbox]', '[role=radio]',
  '[role=switch]', '[role=option]', '[role=combobox]', '[role=treeitem]',
  '[contenteditable=""]', '[contenteditable=true]', '[data-tour]', '[tabindex]:not([tabindex="-1"])'
].join(',')

const STABLE_ATTRS = ['data-tour', 'data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa', 'name', 'aria-label']

/** CSS.escape where the platform has it, the spec algorithm otherwise. */
export function cssEscape(value: string): string {
  const native = (globalThis as { CSS?: { escape?: (s: string) => string } }).CSS?.escape
  if (native) return native(value)
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i)
    const code = value.charCodeAt(i)
    if (code === 0) out += '�'
    else if ((code >= 1 && code <= 31) || code === 127 || (i === 0 && code >= 48 && code <= 57) ||
      (i === 1 && code >= 48 && code <= 57 && value.charCodeAt(0) === 45)) out += `\\${code.toString(16)} `
    else if (i === 0 && code === 45 && value.length === 1) out += `\\${ch}`
    else if (code >= 128 || code === 45 || code === 95 || (code >= 48 && code <= 57) || (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)) out += ch
    else out += `\\${ch}`
  }
  return out
}

function attrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/** Ids that frameworks generate (React useId, Ember, MUI, long numbers, hashes) change between renders or builds. */
export function isStableId(id: string): boolean {
  if (!id || id.length > 60) return false
  if (/[:\s]/.test(id)) return false
  if (/^\d/.test(id)) return false
  if (/\d{3,}/.test(id)) return false
  if (/^(ember|ext-gen|react-|mui-|radix-|headlessui-|rc-|ng-|cdk-|mat-|j_id|yui_|gwt-|downshift-)/i.test(id)) return false
  if (/[a-f0-9]{8,}/i.test(id) && /\d/.test(id)) return false
  return true
}

function isUnique(root: ParentNode, selector: string, el: Element): boolean {
  try {
    const found = root.querySelectorAll(selector)
    return found.length === 1 && found[0] === el
  } catch {
    return false
  }
}

function segment(el: Element): string {
  const tag = el.tagName.toLowerCase()
  const parent = el.parentElement
  if (!parent) return tag
  const same = Array.from(parent.children).filter(c => c.tagName === el.tagName)
  if (same.length === 1) return tag
  return `${tag}:nth-of-type(${same.indexOf(el) + 1})`
}

/** A selector that matches only this element in its document now and survives cosmetic changes. */
export function buildSelector(el: Element): string {
  const root: ParentNode = el.ownerDocument ?? document
  const tag = el.tagName.toLowerCase()

  if (el.id && isStableId(el.id)) {
    const s = `#${cssEscape(el.id)}`
    if (isUnique(root, s, el)) return s
  }
  for (const attr of STABLE_ATTRS) {
    // A data-tour the extension set itself is not in the app's markup: a selector on it would never match after a reload.
    if (attr === 'data-tour' && el.hasAttribute('data-klavoz-ext-tag')) continue
    const v = el.getAttribute(attr)
    if (!v || v.length > 80) continue
    const s = `${tag}[${attr}="${attrValue(v)}"]`
    if (isUnique(root, s, el)) return s
  }

  const parts: string[] = []
  let cur: Element | null = el
  const top = el.ownerDocument?.documentElement
  while (cur && cur !== top) {
    if (cur !== el && cur.id && isStableId(cur.id) && isUnique(root, `#${cssEscape(cur.id)}`, cur)) {
      parts.unshift(`#${cssEscape(cur.id)}`)
      const s = parts.join(' > ')
      if (isUnique(root, s, el)) return s
      // The anchor is unique but the path under it is not: should not happen, keep climbing without it.
      parts.shift()
    }
    parts.unshift(segment(cur))
    const s = parts.join(' > ')
    // A bare tag name (button) is unique only until the page grows a second one.
    const bare = parts.length === 1 && /^[a-z][a-z0-9-]*$/.test(s)
    if (!bare && isUnique(root, s, el)) return s
    cur = cur.parentElement
  }
  return parts.join(' > ')
}

/** The control a click on `el` means: the nearest clickable ancestor, or the element itself. */
export function controlFor(el: Element): Element {
  return el.closest(CONTROL_SELECTOR) ?? el
}

function clean(text: string | null | undefined, max = 60): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function textOf(el: Element): string {
  // Skip hidden helper text and our own UI.
  let out = ''
  el.childNodes.forEach(n => {
    if (n.nodeType === 3) out += n.textContent ?? ''
    else if (n.nodeType === 1) {
      const e = n as Element
      if (e.hasAttribute('data-klavoz-ui') || e.getAttribute('aria-hidden') === 'true') return
      if (/^(script|style|svg|template)$/i.test(e.tagName)) {
        const title = e.querySelector?.('title')?.textContent
        if (title) out += ` ${title} `
        return
      }
      out += ` ${textOf(e)} `
    }
  })
  return out
}

/** Role in the same vocabulary the core screen reader uses: button, link, input:text, combobox... */
export function roleFor(el: Element): string {
  const explicit = el.getAttribute('role')
  if (explicit) return explicit
  const tag = el.tagName.toLowerCase()
  if (tag === 'a') return 'link'
  if (tag === 'button' || tag === 'summary') return 'button'
  if (tag === 'select') return 'combobox'
  if (tag === 'textarea') return 'input:textarea'
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    if (type === 'button' || type === 'submit' || type === 'reset') return 'button'
    return `input:${type}`
  }
  return tag
}

/** A short human label: aria-label, aria-labelledby, label[for], placeholder, title, alt, then the text. Never a field value. */
export function labelFor(el: Element): string {
  const doc = el.ownerDocument
  const aria = clean(el.getAttribute('aria-label'))
  if (aria) return aria
  const by = el.getAttribute('aria-labelledby')
  if (by && doc) {
    const t = clean(by.split(/\s+/).map(id => doc.getElementById(id)?.textContent ?? '').join(' '))
    if (t) return t
  }
  const tag = el.tagName.toLowerCase()
  const isField = tag === 'input' || tag === 'select' || tag === 'textarea'
  if (isField) {
    const type = (el.getAttribute('type') ?? '').toLowerCase()
    if (tag === 'input' && (type === 'button' || type === 'submit' || type === 'reset')) {
      const v = clean(el.getAttribute('value'))
      if (v) return v
    }
    if (el.id && doc) {
      const lab = doc.querySelector(`label[for="${attrValue(el.id)}"]`)
      const t = lab ? clean(textOf(lab)) : ''
      if (t) return t
    }
    const wrap = el.closest('label')
    if (wrap) {
      const t = clean(textOf(wrap))
      if (t) return t
    }
    const ph = clean(el.getAttribute('placeholder'))
    if (ph) return ph
  }
  const title = clean(el.getAttribute('title'))
  if (title && !isField) {
    const text = clean(textOf(el))
    return text || title
  }
  if (title) return title
  if (tag === 'img') {
    const alt = clean(el.getAttribute('alt'))
    if (alt) return alt
  }
  const text = clean(textOf(el))
  if (text) return text
  const img = el.querySelector('img[alt]')
  const alt = clean(img?.getAttribute('alt'))
  if (alt) return alt
  const name = clean(el.getAttribute('name'))
  if (name) return name
  return roleFor(el)
}
