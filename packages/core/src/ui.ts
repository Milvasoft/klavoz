import type { KlavozTheme } from './types.js'

export const DEFAULT_ACCENT = '#3D45AA'
export const DEFAULT_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
export const DEFAULT_Z = 2147483000

/** A host element on document.body with an open shadow root, so app CSS cannot reach Klavoz's UI and back. */
export interface Layer {
  host: HTMLElement
  root: ShadowRoot
  remove(): void
}

/** The theme as CSS variables on :host. */
export function themeVars(theme: KlavozTheme = {}): string {
  return [
    `--klz-accent: ${theme.accent ?? DEFAULT_ACCENT}`,
    `--klz-on-accent: ${theme.onAccent ?? '#fff'}`,
    `--klz-bg: ${theme.background ?? '#fff'}`,
    `--klz-text: ${theme.text ?? '#1b1d2a'}`,
    `--klz-muted: ${theme.muted ?? '#6b6f85'}`,
    `--klz-border: ${theme.border ?? 'rgba(15, 18, 34, 0.14)'}`,
    `--klz-radius: ${theme.radius ?? 12}px`,
    // The shadow root starts from the browser's own styles, so "inherit" is looked up on the page.
    `--klz-font: ${(theme.font === 'inherit' ? getComputedStyle(document.body).fontFamily : theme.font) || DEFAULT_FONT}`
  ].join('; ')
}

export function createLayer(kind: string, css: string, theme: KlavozTheme = {}, fullScreen = false): Layer {
  const host = document.createElement('div')
  host.setAttribute('data-klavoz-ui', kind)
  const z = theme.zIndex ?? DEFAULT_Z
  // The host never catches the pointer itself; only its cards do.
  host.style.cssText = fullScreen
    ? `position: fixed; inset: 0; pointer-events: none; z-index: ${z};`
    : `position: fixed; z-index: ${z};`
  const root = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = `:host { ${themeVars(theme)}; all: initial; } ${css}`
  root.appendChild(style)
  document.body.appendChild(host)
  return { host, root, remove: () => host.remove() }
}

type Child = Node | string | null | undefined | false

/** A small element builder: h('button', { class: 'x', onclick }, 'Text'). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue
    if (name.startsWith('on') && typeof value === 'function') el.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'class') el.className = String(value)
    else if (name === 'style' && typeof value === 'object') Object.assign(el.style, value)
    else if (name === 'value') (el as HTMLInputElement).value = String(value)
    else el.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    el.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return el
}

/** Inline SVG icons (stroke icons, 24 viewBox). */
const ICONS: Record<string, string> = {
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  tour: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  chat: '<path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1H10l-4 3v-3H5a1 1 0 01-1-1V6a1 1 0 011-1z"/>',
  minus: '<path d="M6 12h12"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.5-2.5 2-2.5 3.5M12 17h.01"/>',
  bell: '<path d="M6 9a6 6 0 0112 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 004 0"/>',
  spark: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4M7 7l2 2M15 15l2 2M17 7l-2 2M9 15l-2 2"/>'
}

export function icon(name: keyof typeof ICONS | string, size = 16): SVGSVGElement {
  const wrap = document.createElement('span')
  wrap.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`
  return wrap.firstElementChild as SVGSVGElement
}

/** Whether an event happened inside Klavoz's own UI (tour layer, launcher, a chat marked data-klavoz-ui). */
export function isOwnUi(event: Event): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : []
  for (const node of path) {
    if (node instanceof Element && node.hasAttribute('data-klavoz-ui')) return true
  }
  const target = event.target
  return target instanceof Element && !!target.closest('[data-klavoz-ui]')
}
