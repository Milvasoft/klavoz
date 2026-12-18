/**
 * Service worker: opens the side panel from the toolbar button, injects the core and the content script on enabled
 * origins (on enable and on every page load), routes side panel commands to the tab, keeps the per-tab tour log in
 * chrome.storage.session, and proxies requests to the Klavoz server for content scripts.
 */
import { FETCH_PORT, type ProxyReply, type ProxyRequest } from './content/net.js'
import { applyEvent } from './lib/log.js'
import {
  loadEnabledOrigins, loadLog, loadSettings, loadSite, loadTabState, logKey, normalizeServer, originOf, originPattern, saveTabState,
  setOriginEnabled, tabKey
} from './shared/storage.js'
import type { BackgroundMessage, ContentMessage, ExtEvent, PanelMessage, Reply, TabCommand, TabState, TabStatus } from './shared/types.js'

// Chrome's own openPanelOnActionClick opens the panel without granting activeTab, so the panel could not see which site
// it is on, nor offer to enable it. A click handled here grants it. (The setting is stored, hence the explicit false.)
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => { /* older Chrome */ })
chrome.action.onClicked.addListener(tab => {
  // open() must run inside the click, before anything is awaited.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(err => console.warn('[klavoz] side panel:', errorText(err)))
  // A panel that is already open reads the tab again, now that it may.
  chrome.runtime.sendMessage({ type: 'panel:refresh' } satisfies PanelMessage).catch(() => { /* the panel is closed */ })
})

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

async function hasHostPermission(origin: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [originPattern(origin)] })
  } catch {
    return false
  }
}

async function isInjected(tabId: number): Promise<boolean> {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => !!(globalThis as { __klavozExt?: unknown }).__klavozExt
  })
  return !!r?.result
}

/** Injects klavoz.iife.js then content.js into the tab's top frame, once per document. */
async function inject(tabId: number): Promise<void> {
  if (await isInjected(tabId)) return
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['klavoz.iife.js'], world: 'ISOLATED' })
  } catch (err) {
    // The core is missing from this build; the content script still runs (tags, recording) and reports it.
    console.warn('[klavoz] could not inject klavoz.iife.js:', errorText(err))
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'], world: 'ISOLATED' })
}

async function ensureInjected(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId)
  const origin = originOf(tab.url)
  if (!origin) throw new Error('Klavoz cannot run on this page (only http and https pages).')
  const enabled = await loadEnabledOrigins()
  if (!enabled.includes(origin)) throw new Error(`Klavoz is not enabled on ${origin}. Enable it in the Connect tab.`)
  if (!(await hasHostPermission(origin))) throw new Error(`No access to ${origin}. Enable the site again to grant it.`)
  await inject(tabId)
}

async function toTab<T>(tabId: number, command: TabCommand): Promise<T> {
  const reply = await chrome.tabs.sendMessage<ContentMessage, Reply<T>>(tabId, { type: 'command', command })
  if (!reply) throw new Error('The page did not answer. Reload the tab.')
  if (!reply.ok) throw new Error(reply.error)
  return reply.data as T
}

async function setPlaying(tabId: number, playing: TabState['playing']): Promise<void> {
  await saveTabState(tabId, { ...(await loadTabState(tabId)), playing })
}

/** Plays a recorded goal, on the page where it was recorded: that page is opened first when the tab is elsewhere. */
async function play(tabId: number, goalId: string): Promise<unknown> {
  const url = new URL((await chrome.tabs.get(tabId)).url ?? '')
  const goal = (await loadSite(url.origin)).goals.find(g => g.id === goalId)
  if (!goal?.steps.length) throw new Error('This goal has no recorded steps to play. Record it again.')
  await setPlaying(tabId, { goalId, index: 0 })
  const start = new URL(goal.steps[0].route || '/', url.origin)
  if (start.origin === url.origin && start.pathname + start.search !== url.pathname + url.search) {
    // The content script of the new page asks for the tab state and starts playing.
    await chrome.tabs.update(tabId, { url: start.href })
    return null
  }
  return toTab(tabId, { cmd: 'play', goalId })
}

async function command(tabId: number, c: TabCommand): Promise<unknown> {
  await ensureInjected(tabId)
  if (c.cmd === 'play') return play(tabId, c.goalId)
  if (c.cmd === 'startTour' || c.cmd === 'stopTour') await setPlaying(tabId, null)
  if (c.cmd === 'launcher' || c.cmd === 'recordGoal') {
    const state = await loadTabState(tabId)
    if (c.cmd === 'launcher') state.launcher = c.on
    else state.recording = c.on
    await saveTabState(tabId, state)
  }
  return toTab(tabId, c)
}

// Tour log writes are serialized so events that arrive together do not overwrite each other.
let logChain: Promise<void> = Promise.resolve()
function logEvent(tabId: number, ev: ExtEvent): void {
  if (!ev.kind.startsWith('tour:')) return
  logChain = logChain.then(async () => {
    const logs = applyEvent(await loadLog(tabId), ev)
    await chrome.storage.session.set({ [logKey(tabId)]: logs })
  }).catch(err => console.warn('[klavoz] log:', errorText(err)))
}

async function handle(msg: BackgroundMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'enable': {
      if (!(await hasHostPermission(msg.origin))) throw new Error(`Access to ${msg.origin} was not granted.`)
      await setOriginEnabled(msg.origin, true)
      await inject(msg.tabId)
      return toTab<TabStatus>(msg.tabId, { cmd: 'status' })
    }
    case 'disable': {
      await setOriginEnabled(msg.origin, false)
      await saveTabState(msg.tabId, { launcher: false, recording: false, playing: null })
      try { await toTab(msg.tabId, { cmd: 'destroy' }) } catch { /* not injected */ }
      return null
    }
    case 'command':
      return command(msg.tabId, msg.command)
    case 'hello': {
      const tabId = sender.tab?.id
      return tabId == null ? { launcher: false, recording: false, playing: null } : loadTabState(tabId)
    }
    case 'event': {
      const tabId = sender.tab?.id
      if (tabId != null) {
        logEvent(tabId, msg.event)
        if (msg.event.kind === 'play:progress') await setPlaying(tabId, { goalId: msg.event.goalId, index: msg.event.index })
        if (msg.event.kind === 'play:end') await setPlaying(tabId, null)
        if (msg.event.kind === 'record:end') {
          const state = await loadTabState(tabId)
          await saveTabState(tabId, { ...state, recording: false })
        }
      }
      return null
    }
    case 'clearLog':
      await chrome.storage.session.remove(logKey(msg.tabId))
      return null
  }
}

chrome.runtime.onMessage.addListener((msg: BackgroundMessage, sender, sendResponse: (r: Reply) => void) => {
  if (!msg || typeof msg !== 'object' || !('type' in msg)) return false
  // Content-script events are broadcast to the side panel too; only this worker answers messages.
  handle(msg, sender).then(
    data => sendResponse({ ok: true, data }),
    (err: unknown) => sendResponse({ ok: false, error: errorText(err) })
  )
  return true
})

// Re-inject after every page load on enabled origins.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete') return
  const origin = originOf(tab.url)
  if (!origin) return
  void (async () => {
    const enabled = await loadEnabledOrigins()
    if (!enabled.includes(origin) || !(await hasHostPermission(origin))) return
    await inject(tabId)
  })().catch(err => console.warn('[klavoz] inject:', errorText(err)))
})

chrome.tabs.onRemoved.addListener(tabId => {
  void chrome.storage.session.remove([logKey(tabId), tabKey(tabId)])
})

// Requests to the Klavoz server for content scripts, streamed back over a port.
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== FETCH_PORT || !port.sender?.tab) return
  const abort = new AbortController()
  const post = (m: ProxyReply) => {
    try { port.postMessage(m) } catch { abort.abort() }
  }
  port.onDisconnect.addListener(() => abort.abort())
  port.onMessage.addListener((req: ProxyRequest) => {
    void (async () => {
      const base = normalizeServer((await loadSettings()).server)
      if (!base || !(req.url === base || req.url.startsWith(`${base}/`))) {
        post({ t: 'error', message: 'only the configured Klavoz server is proxied' })
        return
      }
      if (!(await hasHostPermission(new URL(base).origin))) {
        post({ t: 'direct' })
        return
      }
      try {
        const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: abort.signal })
        const headers: [string, string][] = []
        res.headers.forEach((v, k) => headers.push([k, v]))
        post({ t: 'head', status: res.status, statusText: res.statusText, headers })
        if (res.body) {
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            post({ t: 'chunk', data: decoder.decode(value, { stream: true }) })
          }
          const rest = decoder.decode()
          if (rest) post({ t: 'chunk', data: rest })
        }
        post({ t: 'end' })
      } catch (err) {
        if (!abort.signal.aborted) post({ t: 'error', message: errorText(err) })
      }
    })()
  })
})
