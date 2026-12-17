/** Marks elements whose data-tour the extension set, so it can remove them and never overwrites the app's own tags. */
export const APPLIED_ATTR = 'data-klavoz-ext-tag'

export interface TagRule {
  name: string
  selector: string
}

/** Sets data-tour on every element a rule matches. An element the app tagged itself keeps its own name. */
export function applyTags(root: ParentNode, rules: TagRule[]): number {
  let count = 0
  for (const rule of rules) {
    let found: NodeListOf<Element>
    try {
      found = root.querySelectorAll(rule.selector)
    } catch {
      continue
    }
    found.forEach(el => {
      if (el.closest('[data-klavoz-ui]')) return
      const own = el.getAttribute('data-tour')
      if (own !== null && !el.hasAttribute(APPLIED_ATTR)) return
      if (own !== rule.name) el.setAttribute('data-tour', rule.name)
      if (el.getAttribute(APPLIED_ATTR) !== rule.name) el.setAttribute(APPLIED_ATTR, rule.name)
      count++
    })
  }
  return count
}

/** Removes the extension's data-tour from elements no rule matches anymore (all of them when rules is empty). */
export function clearStaleTags(root: ParentNode, rules: TagRule[]): void {
  const wanted = new Set<Element>()
  for (const rule of rules) {
    try {
      root.querySelectorAll(rule.selector).forEach(el => wanted.add(el))
    } catch { /* bad selector */ }
  }
  root.querySelectorAll(`[${APPLIED_ATTR}]`).forEach(el => {
    if (wanted.has(el)) return
    el.removeAttribute(APPLIED_ATTR)
    el.removeAttribute('data-tour')
  })
}

/**
 * Keeps the recorded tags on the page: applies them now and again after every DOM change (SPA re-renders replace
 * elements), so tagged mode works before developers change any code.
 */
export class TagApplier {
  private rules: TagRule[] = []
  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Elements tagged by the last pass. */
  applied = 0

  constructor(private readonly doc: Document, private readonly delayMs = 40) {}

  set(rules: TagRule[]): void {
    this.rules = rules.filter(r => r.name && r.selector)
    clearStaleTags(this.doc, this.rules)
    this.applyNow()
  }

  applyNow(): number {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.applied = this.rules.length ? applyTags(this.doc, this.rules) : 0
    return this.applied
  }

  start(): void {
    if (this.observer) return
    const Observer = this.doc.defaultView?.MutationObserver ?? MutationObserver
    this.observer = new Observer(mutations => {
      if (!this.rules.length) return
      const relevant = mutations.some(m => {
        const t = m.target as Element
        // Our own setAttribute calls leave data-tour equal to the marker; a re-render that dropped it does not.
        if (m.type === 'attributes') return t.hasAttribute(APPLIED_ATTR) && t.getAttribute('data-tour') !== t.getAttribute(APPLIED_ATTR)
        return !t.closest?.('[data-klavoz-ui]')
      })
      if (relevant) this.schedule()
    })
    this.observer.observe(this.doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-tour'] })
  }

  stop(): void {
    this.observer?.disconnect()
    this.observer = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Stops watching and removes every tag the extension set. */
  destroy(): void {
    this.stop()
    this.rules = []
    clearStaleTags(this.doc, [])
    this.applied = 0
  }

  private schedule(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.applyNow()
    }, this.delayMs)
  }
}
