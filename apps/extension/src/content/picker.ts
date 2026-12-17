import { controlFor, labelFor } from '../lib/selector.js'

export type PickMode = 'tag' | 'goal'

const ACCENT = '#3D45AA'

const CSS = `
:host { all: initial; }
.box { position: fixed; pointer-events: none; border: 2px solid ${ACCENT}; background: rgba(61,69,170,.12);
  border-radius: 4px; z-index: 2147483646; display: none; box-sizing: border-box; transition: all 60ms ease-out; }
.box.flash { border-color: #e5484d; background: rgba(229,72,77,.15); }
.tip { position: fixed; pointer-events: none; z-index: 2147483647; display: none; max-width: 320px;
  background: ${ACCENT}; color: #fff; font: 600 12px/1.4 system-ui, sans-serif; padding: 3px 8px; border-radius: 4px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 2147483647; display: none;
  align-items: center; gap: 10px; background: #14162b; color: #fff; font: 500 13px/1.4 system-ui, sans-serif;
  padding: 8px 8px 8px 14px; border-radius: 999px; box-shadow: 0 6px 24px rgba(0,0,0,.25); pointer-events: auto; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #e5484d; }
.bar.tag .dot { background: #8b93ff; }
button { all: unset; cursor: pointer; background: ${ACCENT}; color: #fff; font: 600 12px/1 system-ui, sans-serif;
  padding: 7px 12px; border-radius: 999px; }
button:hover { filter: brightness(1.15); }
`

const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick', 'touchstart', 'touchend', 'submit']

/**
 * The element picker. In tag mode a click captures the element and the page never sees it (capture-phase
 * preventDefault/stopPropagation, only while picking). In goal mode clicks pass through so the owner can click
 * through the app while each one is recorded. Esc exits. Its UI lives in a shadow host marked data-klavoz-ui.
 */
export class Picker {
  mode: PickMode | null = null
  private host: HTMLElement | null = null
  private box!: HTMLElement
  private tip!: HTMLElement
  private bar!: HTMLElement
  private barText!: HTMLElement
  private hovered: Element | null = null
  private lastPick: { el: Element; at: number } | null = null

  constructor(
    private readonly onPick: (el: Element, mode: PickMode) => void,
    private readonly onExit: (mode: PickMode) => void
  ) {}

  start(mode: PickMode): void {
    if (this.mode === mode) return
    if (this.mode) this.stop(false)
    this.mode = mode
    this.ensureUi()
    this.bar.className = `bar ${mode}`
    this.barText.textContent = mode === 'tag'
      ? 'Klavoz: click an element to tag it. Esc to stop.'
      : 'Klavoz is recording: click through the steps of the goal. Esc to stop.'
    this.bar.style.display = 'flex'
    window.addEventListener('pointermove', this.onMove, true)
    window.addEventListener('keydown', this.onKey, true)
    window.addEventListener('scroll', this.onScroll, true)
    if (mode === 'tag') for (const t of BLOCKED) window.addEventListener(t, this.onBlocked, true)
    else window.addEventListener('click', this.onRecordClick, true)
  }

  /** Stops picking; `notify` reports the exit (Esc or the Stop button). */
  stop(notify = false): void {
    const mode = this.mode
    if (!mode) return
    this.mode = null
    window.removeEventListener('pointermove', this.onMove, true)
    window.removeEventListener('keydown', this.onKey, true)
    window.removeEventListener('scroll', this.onScroll, true)
    for (const t of BLOCKED) window.removeEventListener(t, this.onBlocked, true)
    window.removeEventListener('click', this.onRecordClick, true)
    this.hovered = null
    if (this.host) {
      this.box.style.display = 'none'
      this.tip.style.display = 'none'
      this.bar.style.display = 'none'
    }
    if (notify) this.onExit(mode)
  }

  /** Outlines every element a selector matches for a moment. */
  flash(selector: string): number {
    let els: Element[] = []
    try { els = Array.from(document.querySelectorAll(selector)) } catch { return 0 }
    const first = els[0]
    if (!first) return 0
    this.ensureUi()
    first.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setTimeout(() => {
      this.place(first, `${els.length} match${els.length === 1 ? '' : 'es'}`)
      this.box.classList.add('flash')
      setTimeout(() => {
        this.box.classList.remove('flash')
        if (!this.hovered) {
          this.box.style.display = 'none'
          this.tip.style.display = 'none'
        }
      }, 1500)
    }, 250)
    return els.length
  }

  destroy(): void {
    this.stop(false)
    this.host?.remove()
    this.host = null
  }

  private ensureUi(): void {
    if (this.host && this.host.isConnected) return
    const host = document.createElement('div')
    host.setAttribute('data-klavoz-ui', '')
    host.setAttribute('data-klavoz-ext', 'picker')
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;'
    const root = host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = CSS
    this.box = document.createElement('div')
    this.box.className = 'box'
    this.tip = document.createElement('div')
    this.tip.className = 'tip'
    this.bar = document.createElement('div')
    this.bar.className = 'bar'
    const dot = document.createElement('span')
    dot.className = 'dot'
    this.barText = document.createElement('span')
    const stop = document.createElement('button')
    stop.textContent = 'Stop'
    stop.addEventListener('click', () => this.stop(true))
    this.bar.append(dot, this.barText, stop)
    root.append(style, this.box, this.tip, this.bar)
    document.documentElement.appendChild(host)
    this.host = host
  }

  private isOwn(e: Event): boolean {
    return !!this.host && e.composedPath().includes(this.host)
  }

  private targetOf(e: Event): Element | null {
    const t = e.composedPath()[0]
    return t instanceof Element ? controlFor(t) : null
  }

  private place(el: Element, text: string): void {
    const r = el.getBoundingClientRect()
    Object.assign(this.box.style, {
      display: 'block', left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px`
    })
    this.tip.textContent = text
    const above = r.top > 28
    Object.assign(this.tip.style, {
      display: 'block', left: `${Math.max(4, r.left)}px`, top: above ? `${r.top - 26}px` : `${r.bottom + 6}px`
    })
  }

  private readonly onMove = (e: Event): void => {
    if (this.isOwn(e)) return
    const el = this.targetOf(e)
    if (!el || el === this.hovered) return
    this.hovered = el
    const tour = el.getAttribute('data-tour')
    this.place(el, `${labelFor(el)}${tour ? `  ·  data-tour="${tour}"` : ''}`)
  }

  private readonly onScroll = (): void => {
    if (this.hovered) this.place(this.hovered, this.tip.textContent ?? '')
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.stop(true)
  }

  private readonly onBlocked = (e: Event): void => {
    if (this.isOwn(e)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.type !== 'click') return
    const el = this.targetOf(e)
    if (el) this.onPick(el, 'tag')
  }

  private readonly onRecordClick = (e: Event): void => {
    if (this.isOwn(e)) return
    const el = this.targetOf(e)
    if (!el) return
    // A label click also fires a click on its input: record it once.
    const now = Date.now()
    if (this.lastPick && now - this.lastPick.at < 300 && (this.lastPick.el.contains(el) || el.contains(this.lastPick.el))) return
    this.lastPick = { el, at: now }
    this.onPick(el, 'goal')
  }
}
