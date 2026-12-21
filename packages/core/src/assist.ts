/**
 * Help before the user asks: notices someone who seems stuck (clicking the same thing again and again, the same error
 * twice, a form typed in and then left) and offers a tour. It only watches what happens on the page; nothing is sent
 * until the user writes what they want and asks for it.
 */
import { routeOf } from './screen.js'
import { createLayer, h, icon, isOwnUi } from './ui.js'
import type { AssistOptions, KlavozTheme, Labels, StuckInfo } from './types.js'

const RAGE_WINDOW = 2000
const ERROR_WINDOW = 60_000
const ALERTS = '[role=alert], [role=status][aria-live=assertive], .error[aria-live]'
/** At most this many offers in one visit, however long it is. */
const MAX_OFFERS = 3

export interface AssistDeps {
  labels: Labels
  theme?: KlavozTheme
  tourActive(): boolean
  startTour(goal: string): void
  emit(info: StuckInfo): void
}

export function startAssist(options: AssistOptions, deps: AssistDeps): () => void {
  const rage = options.rageClicks ?? 4
  const errors = options.repeatedErrors ?? 2
  const idleMs = options.idleMs ?? 0
  const cooldown = options.cooldownMs ?? 600_000
  const offeredAt = new Map<string, number>()
  let offers = 0
  let card: { remove(): void } | null = null

  const offer = (reason: StuckInfo['reason'], detail: string) => {
    const route = routeOf()
    if (deps.tourActive() || card || offers >= MAX_OFFERS) return
    if (Date.now() - (offeredAt.get(route) ?? -Infinity) < cooldown) return
    offeredAt.set(route, Date.now())
    offers++
    const info: StuckInfo = { reason, route, detail: detail.slice(0, 120) }
    deps.emit(info)
    if (options.onStuck?.(info) === false) return
    card = showOffer(deps, () => { card = null })
  }

  // The same element clicked again and again: it does not do what the user expects.
  let clicks: { el: Element; at: number }[] = []
  const onClick = (event: MouseEvent) => {
    if (!rage || isOwnUi(event) || !(event.target instanceof Element)) return
    const el = event.target.closest('a, button, [role=button], input, label, [onclick], [tabindex]') ?? event.target
    const now = Date.now()
    clicks = clicks.filter(c => now - c.at < RAGE_WINDOW && c.el === el)
    clicks.push({ el, at: now })
    if (clicks.length >= rage) {
      clicks = []
      offer('rage-click', (el.getAttribute('aria-label') || el.textContent || el.tagName).replace(/\s+/g, ' ').trim())
    }
  }

  // The same alert again: what the user tries keeps failing.
  const seen = new Map<string, number[]>()
  let shown = new Set<Element>()
  const scan = () => {
    if (!errors) return
    const now = new Set<Element>()
    for (const el of document.querySelectorAll(ALERTS)) {
      if ((el as HTMLElement).closest('[data-klavoz-ui]')) continue
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!text) continue
      now.add(el)
      if (shown.has(el)) continue
      const times = (seen.get(text) ?? []).filter(t => Date.now() - t < ERROR_WINDOW)
      times.push(Date.now())
      seen.set(text, times)
      if (times.length >= errors) {
        seen.delete(text)
        offer('repeated-error', text)
      }
    }
    shown = now
  }
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(() => scan()) : null
  observer?.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['role', 'hidden', 'class'] })

  // A form typed in and left: the user does not know how to go on.
  let idle: ReturnType<typeof setTimeout> | undefined
  const onInput = (event: Event) => {
    if (!idleMs || isOwnUi(event) || !(event.target instanceof Element) || !event.target.closest('form, [role=form], [role=dialog]')) return
    clearTimeout(idle)
    const route = routeOf()
    idle = setTimeout(() => { if (routeOf() === route) offer('idle-form', '') }, idleMs)
  }
  const onSubmit = () => clearTimeout(idle)

  document.addEventListener('click', onClick, true)
  document.addEventListener('input', onInput, true)
  document.addEventListener('submit', onSubmit, true)
  return () => {
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('submit', onSubmit, true)
    observer?.disconnect()
    clearTimeout(idle)
    card?.remove()
  }
}

/** The small card that offers a tour: the user writes what they want. */
function showOffer(deps: AssistDeps, onClose: () => void): { remove(): void } {
  const L = deps.labels
  const layer = createLayer('assist', CARD_CSS, deps.theme)
  layer.host.style.bottom = '88px'
  layer.host.style.right = '20px'
  const close = () => { layer.remove(); onClose() }
  const input = h('input', { class: 'input', type: 'text', placeholder: L.placeholder, 'aria-label': L.placeholder })
  const go = () => {
    const goal = (input as HTMLInputElement).value.trim()
    if (!goal) { (input as HTMLInputElement).focus(); return }
    close()
    deps.startTour(goal)
  }
  input.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') go(); if ((e as KeyboardEvent).key === 'Escape') close() })
  layer.root.append(h('div', { class: 'card', role: 'dialog', 'aria-label': L.stuckTitle },
    h('header', { class: 'head' }, icon('help', 16), h('span', { class: 'title' }, L.stuckTitle),
      h('button', { type: 'button', class: 'icon', title: L.dismiss, 'aria-label': L.dismiss, onclick: close }, icon('close', 16))),
    h('p', { class: 'text' }, L.stuckText),
    h('div', { class: 'row' }, input, h('button', { type: 'button', class: 'btn primary', onclick: go }, L.showMe))))
  return { remove: close }
}

export const CARD_CSS = `
* { box-sizing: border-box; }
.card {
  width: min(340px, calc(100vw - 40px)); display: flex; flex-direction: column; gap: 10px; padding: 12px 14px;
  border: 1px solid var(--klz-border); border-radius: var(--klz-radius); background: var(--klz-bg); color: var(--klz-text);
  font: 14px/1.45 var(--klz-font); box-shadow: 0 18px 40px rgba(15, 18, 34, 0.22); animation: klz-in .18s ease;
}
@keyframes klz-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.head { display: flex; align-items: center; gap: 6px; color: var(--klz-accent); font-size: 12px; font-weight: 600; }
.title { flex: 1; }
.text { margin: 0; }
.muted { color: var(--klz-muted); }
.row { display: flex; gap: 6px; align-items: center; }
.input {
  flex: 1; min-width: 0; height: 32px; padding: 0 10px; border: 1px solid var(--klz-border); border-radius: 8px;
  background: transparent; color: var(--klz-text); font: 13px var(--klz-font);
}
.input:focus { outline: 2px solid var(--klz-accent); outline-offset: 1px; }
.icon { display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--klz-muted); cursor: pointer; }
.icon:hover { color: var(--klz-text); }
.btn { height: 32px; padding: 0 12px; border: 1px solid var(--klz-border); border-radius: 8px; background: transparent; color: var(--klz-text); font: 500 13px var(--klz-font); cursor: pointer; white-space: nowrap; }
.btn.primary { border-color: var(--klz-accent); background: var(--klz-accent); color: var(--klz-on-accent); }
.btn:focus-visible, .icon:focus-visible { outline: 2px solid var(--klz-accent); outline-offset: 2px; }
.items { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.item { display: flex; gap: 8px; align-items: center; }
.item .text { flex: 1; }
@media (prefers-reduced-motion: reduce) { .card { animation: none; } }
`
