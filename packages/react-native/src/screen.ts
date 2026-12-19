/// <reference path="./native.d.ts" />
/**
 * Reads the screen from React's own tree, as there is no DOM: lists the controls the user can use now (role, label,
 * testID) and what can be scrolled to, and tells where each one is. Rests on internals of React Native's Fabric
 * renderer (fibers, host component names), all of them in this file.
 */
import { maskPersonal, type Screen, type ScreenElement } from '@klavoz/protocol'
import { Dimensions, StyleSheet } from 'react-native'
// The public instance of a host component is made lazily; React Native's own DOM classes get it the same way.
import { getPublicInstanceFromInternalInstanceHandle } from 'react-native/Libraries/ReactNative/RendererProxy'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Fiber {
  tag: number
  type: unknown
  memoizedProps: Record<string, any> | null
  memoizedState: unknown
  stateNode: any
  child: Fiber | null
  sibling: Fiber | null
  return: Fiber | null
}

const CLASS = 1
const ROOT = 3
const HOST = 5
const TEXT = 6
const OFFSCREEN = 22

/** nativeID of Klavoz's own UI, which is never read. */
export const OWN_UI = 'klavoz-ui'

const MAX_ELEMENTS = 70
const MAX_BELOW = 30
const FIELD = /TextInput/
const SWITCH = /Switch$/
const SCROLL = /^(RCT|Android).*ScrollView$/
const STACK = /^RNSScreenStack$|^RNSStackHost$/
const SCREEN = /^RNS(Modal)?Screen$|^RNSStackScreen$/
const TAB = /^RNSTabsScreen/
const ROLES = /^(button|link|tab|radio|checkbox|switch|menuitem|togglebutton|combobox|search|imagebutton|option)$/

/** One control found in this read. */
export interface Target {
  fiber: Fiber
  role: string
  label: string
  tour: string | null
  /** The scroll views around it, the innermost first. */
  scrolls: Fiber[]
  /** The modal windows it is in, the innermost first. */
  modals: Fiber[]
}

export interface ScreenRead {
  screen: Screen
  map: Map<string, Target>
  ms: number
  /** A dialog has opened but nothing of it can be seen yet. */
  opening: boolean
  /** The dialog in front, if any. */
  dialog: unknown
}

const clean = (text: string | null | undefined, length = 80) =>
  maskPersonal((text ?? '').replace(/\s+/g, ' ').trim()).slice(0, length)

const name = (f: Fiber) => (typeof f.type === 'string' ? f.type : '')

function* children(f: Fiber): Generator<Fiber> {
  for (let c = f.child; c; c = c.sibling) yield c
}

const instanceOf = (f: Fiber): any => getPublicInstanceFromInternalInstanceHandle(f)

export function rectOf(f: Fiber): Rect | null {
  try {
    const r = instanceOf(f)?.getBoundingClientRect?.()
    return r && (r.width > 0 || r.height > 0) ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
  } catch {
    return null
  }
}

/** The current root of the tree a mounted view belongs to. */
function rootOf(view: any): Fiber | null {
  let f: Fiber | null = view?.__internalInstanceHandle ?? null
  while (f && f.tag !== ROOT) f = f.return
  return f ? (f.stateNode.current as Fiber) : null
}

/** The first host components at or below a fiber, through the composite ones between. */
function hosts(f: Fiber, test: RegExp): Fiber[] {
  const out: Fiber[] = []
  const walk = (n: Fiber) => {
    if (n.tag === HOST) {
      if (test.test(name(n))) out.push(n)
      return
    }
    for (const c of children(n)) walk(c)
  }
  for (const c of children(f)) walk(c)
  return out
}

function hiddenHost(p: Record<string, any>): boolean {
  if (p.accessibilityElementsHidden || p['aria-hidden'] || p.importantForAccessibility === 'no-hide-descendants')
    return true
  if (p.pointerEvents === 'none') return true
  const style = StyleSheet.flatten(p.style) as Record<string, unknown> | undefined
  return style?.display === 'none' || style?.opacity === 0 || style?.pointerEvents === 'none'
}

/** The text a person reads in a subtree; a field's value is the user's own and is left out. */
function textOf(f: Fiber): string {
  const parts: string[] = []
  const walk = (n: Fiber) => {
    if (n.tag === OFFSCREEN && n.memoizedState !== null) return
    if (n.tag === TEXT) {
      if (typeof n.memoizedProps === 'string') parts.push(n.memoizedProps)
      return
    }
    if (n.tag === HOST) {
      const p = n.memoizedProps ?? {}
      if (FIELD.test(name(n)) || p.accessibilityElementsHidden || p.importantForAccessibility === 'no-hide-descendants')
        return
      const label = p.accessibilityLabel ?? p['aria-label']
      if (label) {
        parts.push(label)
        return
      }
      // A Text with a single string has no text child of its own.
      if (!n.child && typeof p.children === 'string') parts.push(p.children)
      if (!n.child && typeof p.children === 'number') parts.push(String(p.children))
    }
    for (const c of children(n)) walk(c)
  }
  walk(f)
  return parts.join(' ')
}

const pressable = (n: Fiber, p: Record<string, any>) =>
  typeof p.onClick === 'function' ||
  name(n) === 'RNGestureHandlerButton' ||
  (p.accessible === true && ROLES.test(p.accessibilityRole ?? p.role ?? ''))

const stateText = (p: Record<string, any>) => {
  const s = { ...p.accessibilityState }
  const on = p['aria-checked'] ?? p['aria-selected'] ?? s.checked ?? s.selected
  if (on === true) return ' (selected)'
  if (on === false) return ' (not selected)'
  return (p['aria-expanded'] ?? s.expanded) ? ' (open)' : ''
}

/** Whether a dialog is a window of its own (a React Native Modal), not a view of the page. */
export const isWindow = (dialog: unknown) => !!dialog && /ModalHostView$/.test(name(dialog as Fiber))

/** What a field holds, to notice typing: React Native counts the changes of a field the app does not control too. */
export function fieldState(t: Target): string | null {
  if (t.role !== 'input:text') return null
  // A fiber kept from an earlier read may be the stale one of its pair; the node's own props are always the last.
  const p = t.fiber.stateNode?.canonical?.currentProps ?? t.fiber.memoizedProps ?? {}
  return `${p.mostRecentEventCount ?? 0}|${p.text ?? p.value ?? ''}`
}

export interface ReadOptions {
  /** testIDs of areas that are never read, with everything in them. */
  ignore?: string[]
  /** What still blocks the goal, from the app. */
  requirements?: string[]
}

/** Reads what is on the screen now. `view` is any mounted view of the app. */
export function readScreen(view: unknown, route: string, options: ReadOptions = {}): ScreenRead {
  const started = Date.now()
  const root = rootOf(view)
  const win = Dimensions.get('window')
  const found: Target[] = []
  const titles: string[] = []
  const headings: string[] = []
  const messages: string[] = []
  const opened: Fiber[] = []
  let openTab: string | null = null

  const walk = (n: Fiber, scrolls: Fiber[], inControl: boolean, modals: Fiber[]) => {
    // Frozen screens and hidden Suspense content stay in the tree.
    if (n.tag === OFFSCREEN && n.memoizedState !== null) return
    if (n.tag !== HOST) {
      for (const c of children(n)) walk(c, scrolls, inControl, modals)
      return
    }
    const p = n.memoizedProps ?? {}
    const type = name(n)
    if (p.nativeID === OWN_UI || (p.testID && options.ignore?.includes(p.testID))) return
    if (STACK.test(type)) {
      // Only the screen on top can be used; the ones under it are still mounted.
      const top = hosts(n, SCREEN).pop()
      if (top) walk(top, [], false, modals)
      return
    }
    if (type === 'RNSScreenStackHeaderConfig' && p.title && !p.hidden) titles.push(clean(p.title))
    // Every tab stays mounted: the container says which one is open.
    if (/^RNSTabsHost/.test(type)) openTab = p.navStateRequest?.selectedScreenKey ?? null
    if (TAB.test(type) && openTab && p.screenKey !== openTab) return
    if (SCREEN.test(type) && p.activityState === 0) return
    if (hiddenHost(p)) return
    // A Modal is a window of its own over everything else.
    if (
      p.accessibilityViewIsModal ||
      p['aria-modal'] ||
      (/ModalHostView$/.test(type) && p.visible !== false && n.child)
    ) {
      modals = [n, ...modals]
      opened.push(n)
    }

    const role: string = p.role ?? p.accessibilityRole ?? ''
    if (role === 'header' || role === 'heading') headings.push(clean(textOf(n), 60))
    if (role === 'alert' || p.accessibilityLiveRegion === 'polite' || p.accessibilityLiveRegion === 'assertive')
      messages.push(clean(textOf(n), 160))

    const disabled = p.accessibilityState?.disabled || p['aria-disabled'] || p.enabled === false
    const field = FIELD.test(type)
    const toggle = SWITCH.test(type)
    if (!disabled && !inControl && (field || toggle || pressable(n, p))) {
      const own = clean(p.accessibilityLabel ?? p['aria-label']) || (field ? clean(p.placeholder) : clean(textOf(n)))
      const fill = field
        ? p.text || p.value || p.defaultValue
          ? ' (filled)'
          : ' (empty)'
        : toggle
          ? (p.value ?? p.on)
            ? ' (selected)'
            : ' (not selected)'
          : stateText(p)
      const tour = typeof p.testID === 'string' ? clean(p.testID, 60) : null
      if (own || tour) {
        found.push({
          fiber: n,
          role: field ? 'input:text' : toggle ? 'switch' : role || 'button',
          label: `${own}${fill}`.trim(),
          tour,
          scrolls,
          modals,
        })
      }
      // What is drawn inside a button belongs to it, except a button of its own (a switch in a row).
      for (const c of children(n)) walk(c, scrolls, !hasControl(n), modals)
      return
    }
    const inner = SCROLL.test(type) ? [n, ...scrolls] : scrolls
    for (const c of children(n)) walk(c, inner, inControl, modals)
  }
  if (root) walk(root, [], false, [])

  // The window in front: the last one opened that has something to use. Empty layers (toasts, closed sheets) are not it.
  const modal = opened.filter((m) => found.some((t) => t.modals.includes(m) && rectOf(t.fiber))).pop() ?? null
  const top = opened.filter((m) => /ModalHostView$/.test(name(m)) && found.some((t) => t.modals.includes(m))).pop()
  const opening = !!top && !found.some((t) => t.modals.includes(top) && rectOf(t.fiber))
  const usable = modal ? found.filter((t) => t.modals.includes(modal)) : found

  const seen: Target[] = []
  const below: Target[] = []
  for (const t of usable) {
    const r = rectOf(t.fiber)
    if (!r || r.width < 2 || r.height < 2) continue
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const inside = (b: Rect) => cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height
    const visible =
      inside({ x: 0, y: 0, ...win }) &&
      t.scrolls.every((s) => {
        const b = rectOf(s)
        return !b || inside(b)
      })
    if (visible) seen.push(t)
    else if (t.scrolls.length && below.length < MAX_BELOW) below.push(t)
  }

  const map = new Map<string, Target>()
  const elements: ScreenElement[] = []
  for (const t of [...seen, ...below]) {
    if (elements.length >= MAX_ELEMENTS) break
    const id = `e${elements.length + 1}`
    map.set(id, t)
    elements.push({ id, role: t.role, label: t.label, tour: t.tour })
  }
  const state: string[] = []
  if (modal)
    state.push(
      `BLOCKING dialog in front: ${clean(textOf(modal), 160) || 'untitled'}. Only its controls are listed; it must be closed or answered first`,
    )
  const heads = [...new Set(headings.filter(Boolean))].slice(0, 3)
  if (heads.length) state.push(`headings: ${heads.join(' / ')}`)
  const said = [...new Set(messages.filter(Boolean))].slice(0, 3)
  if (said.length) state.push(`messages: ${said.join(' / ')}`)
  return {
    opening,
    dialog: modal,
    screen: {
      route: maskPersonal(route),
      title: titles.pop() ?? heads[0] ?? '',
      state: state.join('; '),
      unmet: options.requirements ?? [],
      elements,
    },
    map,
    ms: Date.now() - started,
  }
}

function hasControl(f: Fiber): boolean {
  const walk = (n: Fiber): boolean => {
    if (n.tag === HOST && (FIELD.test(name(n)) || SWITCH.test(name(n)) || pressable(n, n.memoizedProps ?? {})))
      return true
    for (const c of children(n)) if (walk(c)) return true
    return false
  }
  for (const c of children(f)) if (walk(c)) return true
  return false
}

/** Scrolls the nearest vertical list so the target sits in its middle; false when it is in view already. */
export function bringIntoView(t: Target): boolean {
  const scroll = t.scrolls[0]
  const r = rectOf(t.fiber)
  const box = scroll && rectOf(scroll)
  if (!scroll || !r || !box) return false
  const bottom = Math.min(box.y + box.height, Dimensions.get('window').height)
  // The tab bar floats over the end of a page.
  if (r.y >= box.y + 8 && r.y + r.height <= bottom - 110) return false
  const content = scroll.child ? hosts(scroll, /./)[0] : null
  const c = content && rectOf(content)
  for (let n: Fiber | null = scroll.return; n; n = n.return) {
    if (n.tag === CLASS && typeof n.stateNode?.scrollTo === 'function') {
      const at = c ? r.y - c.y : r.y - box.y
      n.stateNode.scrollTo({ y: Math.max(0, at - (bottom - box.y) / 2 + r.height / 2), animated: true })
      return true
    }
  }
  return false
}

/** The same control in a later read (the app drew it anew): its testID and role, else its label. */
export function findAgain(read: ScreenRead, was: Target): Target | null {
  const bare = (l: string) => l.replace(/ \((selected|not selected|open|filled|empty)\)$/, '')
  const all = [...read.map.values()].filter((t) => t.role === was.role && t.tour === was.tour)
  return all.find((t) => bare(t.label) === bare(was.label)) ?? (was.tour && all.length === 1 ? (all[0] ?? null) : null)
}
