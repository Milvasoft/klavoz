/**
 * The crawl: opens the start page, reads its controls, follows the links of the same site breadth-first and clicks the
 * tabs and menu buttons of every page to see what they reveal. It never clicks or follows what the deny list stops.
 */
import { maskPersonal } from '@klavoz/protocol'
import { findBrowser, launchBrowser, type Tab, type Timing } from './browser.js'
import { denyReason } from './deny.js'
import type { PageControl, PageRead } from './page.js'
import { buildPlaces, refKey, type BuildResult, type CrawledPage, type Observation, type Ref, type SeenControl } from './places.js'
import { pageUrl, routeOf, routePattern, sameOrigin } from './routes.js'

export interface LoginContext {
  /** The page; it has goto, click, type, enter, waitFor, evaluate and url. */
  page: Tab
  /** The start address given to the scanner. */
  url: string
}

export interface ScanOptions {
  /** Where to start, such as http://localhost:5173. */
  url: string
  /** Most pages to open. Default 30. */
  maxPages?: number
  /** Most tabs and menus to click on one page. Default 20. */
  maxClicks?: number
  /** How many clicks deep to go on one page: 2 opens a menu and a submenu. Default 2. */
  depth?: number
  /** Show the browser window. */
  headed?: boolean
  /** The browser's path; found on the usual paths when not given. */
  chrome?: string
  /** Signs in before the crawl. */
  login?: (context: LoginContext) => Promise<void>
  timing?: Partial<Timing>
  /** Progress lines. */
  log?: (line: string) => void
}

export interface SkippedControl { route: string; label: string; reason: string }

export interface ScanResult extends BuildResult {
  pages: { route: string; url: string; title: string }[]
  /** Controls the scanner did not click or follow, and why. */
  skipped: SkippedControl[]
  /** Pages or clicks that failed. */
  errors: string[]
}

const toRef = (c: Pick<PageControl, 'tour' | 'role' | 'label'>): Ref => ({ tour: c.tour, role: c.role, label: c.label })
type Target = Pick<PageControl, 'tour' | 'role' | 'label' | 'nth'>

/** Scans a running app and returns its draft map with what was seen on the way. */
export async function scan(options: ScanOptions): Promise<ScanResult> {
  const path = options.chrome ?? findBrowser()
  if (!path) throw new Error('no Chrome, Edge, Chromium or Brave found; pass --chrome <path> or set KLAVOZ_CHROME')
  const browser = await launchBrowser({ path, headed: options.headed, timing: { quietMs: 400, maxMs: 8000, ...options.timing } })
  try {
    return await crawl(browser.tab, options)
  } finally {
    await browser.close()
  }
}

/** The crawl itself, on a tab that is already open. */
export async function crawl(tab: Tab, options: ScanOptions): Promise<ScanResult> {
  const log = options.log ?? (() => {})
  const maxPages = options.maxPages ?? 30
  const maxClicks = options.maxClicks ?? 20
  const depth = options.depth ?? 2
  const start = new URL(options.url).toString()

  if (options.login) {
    log('signing in with the login script')
    await tab.goto(start)
    await options.login({ page: tab, url: start })
  }

  const pages: CrawledPage[] = []
  const pageList: ScanResult['pages'] = []
  const seen: Observation[] = []
  const skipped: SkippedControl[] = []
  const errors: string[] = []
  const queued = new Set<string>()
  const queue: { url: string; parent: string | null; via: Target[] }[] = [{ url: start, parent: null, via: [] }]
  queued.add(routePattern(routeOf(start)))
  const skip = (route: string, label: string, reason: string) => {
    if (!skipped.some(s => s.route === route && s.label === label)) skipped.push({ route, label, reason })
  }

  const mask = (c: PageControl): PageControl => ({ ...c, label: maskPersonal(c.label), hint: maskPersonal(c.hint) })
  const seenControl = (c: PageControl): SeenControl => {
    let to: string | null = null
    if (c.href && /^https?:/.test(c.href) && sameOrigin(c.href, start)) to = routePattern(routeOf(c.href))
    return { ...toRef(c), kind: c.kind, to, inNav: c.inNav, inForm: c.inForm, inRow: c.inRow, submit: c.submit, hint: c.hint }
  }
  const record = (route: string, clicks: Target[], controls: PageControl[]) => {
    for (const c of controls) seen.push({ route, clicks: clicks.map(toRef), control: seenControl(c) })
  }
  const read = async () => {
    const r = await tab.read()
    return { ...r, controls: r.controls.map(mask) } as PageRead
  }

  while (queue.length && pages.length < maxPages) {
    const item = queue.shift()!
    let base: PageRead
    try {
      await tab.goto(item.url)
      base = await read()
    } catch (error) {
      errors.push(`${item.url}: ${(error as Error).message}`)
      continue
    }
    if (!sameOrigin(base.url, start)) { errors.push(`${item.url}: went to another site (${new URL(base.url).origin})`); continue }
    const route = routePattern(routeOf(base.url))
    // A redirect (to a login page, say) may land on a page that is already done.
    if (pages.some(p => p.route === route)) continue
    queued.add(route)
    const heading = base.headings[0] ?? base.title
    pages.push({ route, heading, parent: item.parent, via: item.via.map(toRef) })
    pageList.push({ route, url: base.url, title: base.title })
    log(`page ${pages.length}/${maxPages} ${route}  (${base.controls.length} controls)`)
    record(route, [], base.controls)

    const follow = (controls: PageControl[], via: Target[]) => {
      for (const c of controls) {
        if (c.kind !== 'link' && c.kind !== 'tab' && c.kind !== 'menuitem') continue
        if (!c.href || !/^https?:/.test(c.href) || !sameOrigin(c.href, start)) continue
        const reason = denyReason({ ...c, role: 'link' })
        if (reason) { skip(route, c.label, reason); continue }
        const to = routePattern(routeOf(c.href))
        if (queued.has(to)) continue
        queued.add(to)
        queue.push({ url: pageUrl(c.href), parent: route, via: [...via, c] })
      }
    }
    follow(base.controls, [])

    // Tabs and menus: each from a fresh load of the page, with the clicks before it done again.
    let clicks = 0
    const tried = new Set<string>()
    const explore = async (chain: Target[], controls: PageControl[], before: Set<string>) => {
      if (chain.length >= depth) return
      const openers = controls.filter(c => (c.opens || (c.kind === 'tab' && !c.selected)) && !c.inRow && c.kind !== 'field')
      for (const c of openers) {
        if (clicks >= maxClicks) return
        const key = [...chain, c].map(t => `${refKey(t)}#${t.nth}`).join(' > ')
        if (tried.has(key) || chain.some(t => refKey(t) === refKey(c))) continue
        tried.add(key)
        const reason = denyReason({ ...c, role: c.kind === 'link' ? 'button' : c.role })
        if (reason) { skip(route, c.label, reason); continue }
        clicks++
        try {
          await tab.goto(item.url)
          for (const step of chain) if (!(await tab.clickControl(step))) throw new Error(`"${step.label}" was not there again`)
          if (!(await tab.clickControl(c))) throw new Error(`"${c.label}" was not there again`)
          const after = await read()
          const now = routePattern(routeOf(after.url))
          if (now !== route) {
            // It went to another page: that page is reached through this click.
            if (sameOrigin(after.url, start) && !queued.has(now)) { queued.add(now); queue.push({ url: pageUrl(after.url), parent: route, via: [...chain, c] }) }
            continue
          }
          const fresh = after.controls.filter(a => !before.has(refKey(a)))
          log(`  ${[...chain, c].map(t => t.label).join(' > ')}: ${fresh.length} new`)
          record(route, [...chain, c], fresh)
          follow(fresh, [...chain, c])
          await explore([...chain, c], fresh, new Set([...before, ...fresh.map(refKey)]))
        } catch (error) {
          errors.push(`${route}: clicking ${[...chain, c].map(t => `"${t.label}"`).join(' > ')} failed: ${(error as Error).message}`)
        }
      }
    }
    await explore([], base.controls, new Set(base.controls.map(refKey)))
  }

  const built = buildPlaces(pages, seen)
  if (queue.length) built.notes.push(`stopped at ${maxPages} pages; ${queue.length} more were found (raise --max-pages)`)
  return { ...built, pages: pageList, skipped, errors }
}
