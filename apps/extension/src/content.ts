/**
 * Content script, injected by the background (after klavoz.iife.js, ISOLATED world) on enabled origins. Creates the
 * Klavoz instance from the stored settings, forwards tour events, applies recorded tags, and runs the picker.
 * Content scripts do not see the page's history.pushState; the core polls location.href for route changes.
 */
import type { TourMode } from '@klavoz/protocol'
import { type KlavozInstance, klavozGlobal } from './content/klavoz-api.js'
import { createExtensionFetch } from './content/net.js'
import { Picker, type PickMode } from './content/picker.js'
import { buildSelector, labelFor, roleFor } from './lib/selector.js'
import { findRecorded, isTyped, isVisible, stepText } from './lib/replay.js'
import { APPLIED_ATTR, TagApplier } from './lib/tags.js'
import { isSettingsChange, loadSettings, loadSite, normalizeServer, siteKey } from './shared/storage.js'
import type { BackgroundMessage, ContentMessage, ExtEvent, Reply, Settings, TabCommand, TabState, TabStatus } from './shared/types.js'

declare global {
  // eslint-disable-next-line no-var
  var __klavozExt: { version: number } | undefined
}

if (!globalThis.__klavozExt) {
  globalThis.__klavozExt = { version: 1 }
  void main()
}

function send(msg: BackgroundMessage): void {
  chrome.runtime.sendMessage(msg).catch(() => { /* side panel closed or worker asleep */ })
}

function emit(event: ExtEvent): void {
  send({ type: 'event', event })
}

async function main(): Promise<void> {
  // Listening starts before anything is awaited: the background sends its first command right after injecting this
  // script, and the command waits here until the setup below is done.
  let setUp!: () => void
  const ready = new Promise<void>(resolve => { setUp = resolve })
  chrome.runtime.onMessage.addListener(onMessage)

  const origin = location.origin
  let settings: Settings = await loadSettings()
  let instance: KlavozInstance | null = null
  let unsubscribe: (() => void)[] = []
  let unmountLauncher: (() => void) | null = null
  let createError: string | undefined
  let tourActive = false
  let launcherWanted = false
  let playing = false

  const tagger = new TagApplier(document)
  tagger.start()
  const applySite = async () => {
    const site = await loadSite(origin)
    tagger.set(site.tags.map(t => ({ name: t.name, selector: t.selector })))
  }
  await applySite()

  const picker = new Picker(onPick, mode => emit(mode === 'tag' ? { kind: 'pick:end' } : { kind: 'record:end' }))

  function destroyInstance(): void {
    unmountLauncher?.()
    unmountLauncher = null
    unsubscribe.forEach(u => u())
    unsubscribe = []
    try { instance?.destroy() } catch { /* already gone */ }
    instance = null
    tourActive = false
  }

  function createInstance(): void {
    destroyInstance()
    createError = undefined
    const K = klavozGlobal()
    if (!K) {
      createError = 'The Klavoz core (klavoz.iife.js) is not loaded. Rebuild the extension after building packages/core.'
      return
    }
    const server = normalizeServer(settings.server)
    if (!server) {
      createError = 'No server URL. Set it in the Connect tab.'
      return
    }
    try {
      const net = createExtensionFetch(server, (tourId, outcomes) => emit({ kind: 'tour:outcomes', tourId, outcomes }))
      const k = K.createKlavoz({
        server,
        key: settings.key || undefined,
        mode: settings.mode,
        locale: settings.locale || undefined,
        debug: settings.debug,
        // Without a language of its own the bubble speaks the page's, else the browser's.
        labels: /^tr/i.test(settings.locale || document.documentElement.lang || navigator.language) ? K.labelsTr : undefined,
        ignore: '[data-klavoz-ext]',
        fetch: net.fetch
      })
      instance = k
      unsubscribe = [
        k.on('tour:start', e => {
          tourActive = true
          emit({ kind: 'tour:start', tourId: e.tourId, goal: e.goal, at: Date.now() })
        }),
        k.on('tour:step', e => emit({
          kind: 'tour:step',
          tourId: e.tourId,
          number: e.number,
          screenMs: e.screenMs,
          elements: typeof e.elements === 'number' ? e.elements : Array.isArray(e.elements) ? (e.elements as unknown[]).length : 0,
          mode: e.mode,
          step: { target: e.step.target, text: e.step.text, waitFor: e.step.waitFor, done: e.step.done, metrics: e.step.metrics },
          targetLabel: e.mode === 'recorded' ? e.step.target : net.tap.labelOf(e.tourId, e.step.target),
          previous: e.previous ?? null,
          at: Date.now()
        })),
        k.on('tour:end', e => {
          tourActive = false
          if (playing) {
            playing = false
            emit({ kind: 'play:end' })
          }
          emit({ kind: 'tour:end', tourId: e.tourId, outcome: e.outcome, goalReached: e.goalReached, steps: e.steps, at: Date.now() })
        }),
        k.on('tour:error', e => emit({ kind: 'tour:error', tourId: e.tourId, message: e.message }))
      ]
      if (launcherWanted) unmountLauncher = k.mountLauncher({ title: 'Klavoz' })
    } catch (err) {
      createError = err instanceof Error ? err.message : String(err)
      instance = null
    }
  }

  async function play(goalId: string, from: number): Promise<void> {
    if (!instance) createInstance()
    if (!instance) throw new Error(createError ?? 'Klavoz is not running on this page.')
    const goal = (await loadSite(origin)).goals.find(g => g.id === goalId)
    if (!goal?.steps.length) throw new Error('This goal has no recorded steps to play.')
    picker.stop(false)
    // Ends a running tour first, so its end is not taken for the end of this one.
    instance.stopTour()
    playing = true
    emit({ kind: 'play:progress', goalId, index: from })
    void instance.playSteps({
      title: goal.question || goal.id,
      from,
      steps: goal.steps.map(s => ({
        text: stepText(s, settings.locale),
        waitFor: isTyped(s) ? 'input' : 'click',
        label: s.label,
        find: () => findRecorded(s, isVisible)
      })),
      onProgress: index => emit({ kind: 'play:progress', goalId, index })
    })
  }

  function onPick(el: Element, mode: PickMode): void {
    const extTag = el.getAttribute(APPLIED_ATTR)
    const info = { selector: buildSelector(el), label: labelFor(el), role: roleFor(el), tagName: el.tagName.toLowerCase(), tour: el.getAttribute('data-tour') }
    if (mode === 'tag') {
      let matches = 0
      try { matches = document.querySelectorAll(info.selector).length } catch { /* invalid */ }
      emit({ kind: 'picked', ...info, tour: extTag ? null : info.tour, extTag, matches })
    } else {
      emit({ kind: 'recorded', step: { ...info, route: location.pathname + location.search } })
    }
  }

  function status(): TabStatus {
    return {
      url: location.href,
      klavoz: !!instance,
      error: createError,
      tourActive: instance?.tourActive ?? tourActive,
      mode: settings.mode,
      tagsApplied: tagger.applied,
      picking: picker.mode === 'tag',
      recording: picker.mode === 'goal',
      launcher: !!unmountLauncher
    }
  }

  async function handle(c: TabCommand): Promise<unknown> {
    switch (c.cmd) {
      case 'status':
        return status()
      case 'startTour':
        if (!instance) createInstance()
        if (!instance) throw new Error(createError ?? 'Klavoz is not running on this page.')
        picker.stop(false)
        void instance.startTour({ goal: c.goal, model: c.model || undefined, hint: c.hint }).catch((err: unknown) => {
          emit({ kind: 'tour:error', tourId: '', message: err instanceof Error ? err.message : String(err) })
        })
        return status()
      case 'play':
        await play(c.goalId, 0)
        return status()
      case 'stopTour':
        instance?.stopTour()
        return status()
      case 'setMode':
        settings = { ...settings, mode: c.mode as TourMode }
        instance?.setMode(c.mode)
        return status()
      case 'launcher':
        launcherWanted = c.on
        if (c.on && !unmountLauncher) {
          if (!instance) createInstance()
          if (!instance) throw new Error(createError ?? 'Klavoz is not running on this page.')
          unmountLauncher = instance.mountLauncher({ title: 'Klavoz' })
        } else if (!c.on && unmountLauncher) {
          unmountLauncher()
          unmountLauncher = null
        }
        return status()
      case 'pick':
        if (c.on) picker.start('tag')
        else picker.stop(false)
        return status()
      case 'recordGoal':
        if (c.on) picker.start('goal')
        else picker.stop(false)
        return status()
      case 'highlight':
        return picker.flash(c.selector)
      case 'destroy':
        picker.destroy()
        destroyInstance()
        tagger.destroy()
        chrome.runtime.onMessage.removeListener(onMessage)
        chrome.storage.onChanged.removeListener(onStorage)
        globalThis.__klavozExt = undefined
        return null
    }
  }

  function onMessage(msg: ContentMessage, _sender: chrome.runtime.MessageSender, sendResponse: (r: Reply) => void): boolean {
    if (msg?.type !== 'command') return false
    ready.then(() => handle(msg.command)).then(
      data => sendResponse({ ok: true, data }),
      (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
    )
    return true
  }
  function onStorage(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
    if (area === 'local' && siteKey(origin) in changes) void applySite()
    if (area === 'sync' && isSettingsChange(changes)) {
      void loadSettings().then(s => {
        settings = s
        if (!tourActive) createInstance()
      })
    }
  }
  chrome.storage.onChanged.addListener(onStorage)

  // Tab state from the background: show the launcher again and resume goal recording after a full page load.
  const state = await chrome.runtime.sendMessage({ type: 'hello' } satisfies BackgroundMessage).catch(() => null) as Reply<TabState> | null
  if (state?.ok && state.data) {
    launcherWanted = state.data.launcher
    if (state.data.recording) picker.start('goal')
  }
  createInstance()
  setUp()
  emit({ kind: 'ready', url: location.href, klavoz: !!instance, error: createError })
  if (state?.ok && state.data?.playing) {
    const { goalId, index } = state.data.playing
    await play(goalId, index).catch((err: unknown) => {
      emit({ kind: 'play:end' })
      emit({ kind: 'tour:error', tourId: '', message: err instanceof Error ? err.message : String(err) })
    })
  }
}
