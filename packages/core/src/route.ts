/**
 * Notices URL changes without a router: history.pushState/replaceState are wrapped once, popstate and hashchange are
 * heard, and location.href is polled as a fallback (for routers that keep their own reference to the history methods).
 */
type Listener = () => void

const listeners = new Set<Listener>()
const EVENT = 'klavoz:locationchange'
let patched = false
let poll: ReturnType<typeof setInterval> | null = null
let lastHref = ''

const fire = () => {
  if (location.href === lastHref) return
  lastHref = location.href
  listeners.forEach(fn => fn())
}

function patch() {
  if (patched) return
  patched = true
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = history[name]
    history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
      const result = original.apply(this, args)
      window.dispatchEvent(new Event(EVENT))
      return result
    } as History['pushState']
  }
}

/** Calls fn after the URL changed; returns the unsubscribe function. */
export function watchRoute(fn: Listener): () => void {
  patch()
  if (!listeners.size) {
    lastHref = location.href
    window.addEventListener(EVENT, fire)
    window.addEventListener('popstate', fire)
    window.addEventListener('hashchange', fire)
    poll = setInterval(fire, 400)
  }
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
    if (listeners.size) return
    window.removeEventListener(EVENT, fire)
    window.removeEventListener('popstate', fire)
    window.removeEventListener('hashchange', fire)
    if (poll) clearInterval(poll)
    poll = null
  }
}
