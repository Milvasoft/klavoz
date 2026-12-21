import type { GoalReport, ServerConfig, TourMode, TourStats } from '@klavoz/protocol'
import './select.js'
import type { KlzSelect } from './select.js'
import { buildGoalHint, configSnippet, exportJson, hintFromSteps, suggestGoalId, tagsSnippet } from '../lib/goals.js'
import { liveTourOf } from '../lib/replay.js'
import { tourTotals } from '../lib/log.js'
import { isValidTagName, slugify, suggestTagName } from '../lib/slug.js'
import {
  loadAdminKey, loadEnabledOrigins, loadLog, loadSettings, loadSite, logKey, normalizeServer, originOf, originPattern,
  saveAdminKey, saveSettings, saveSite, siteKey
} from '../shared/storage.js'
import type {
  BackgroundMessage, ExtEvent, GoalRecording, PanelMessage, RecordedStep, Reply, Settings, SiteData, TabCommand, TabStatus, TourLog
} from '../shared/types.js'
import { DEFAULT_SETTINGS } from '../shared/types.js'

// ---------- helpers ----------

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} missing`)
  return el as T
}

type Child = Node | string | null | undefined | false
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v)
    else if (v === true) el.setAttribute(k, '')
    else if (v !== false) el.setAttribute(k, v)
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}

function showResult(id: string, text: string, kind: 'ok' | 'err' | 'info' = 'info'): void {
  const el = $(id)
  el.hidden = !text
  el.textContent = text
  el.className = `result ${kind === 'info' ? '' : kind}`
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

async function bg<T>(msg: BackgroundMessage): Promise<T> {
  const reply = await chrome.runtime.sendMessage<BackgroundMessage, Reply<T>>(msg)
  if (!reply) throw new Error('The extension did not answer.')
  if (!reply.ok) throw new Error(reply.error)
  return reply.data as T
}

function fmtMs(ms: number | null | undefined): string {
  if (ms == null) return '-'
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`
}
function fmtCost(c: number | null | undefined): string {
  if (c == null) return '-'
  return c < 0.01 ? `$${c.toFixed(5)}` : `$${c.toFixed(4)}`
}
function fmtTime(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
async function copy(text: string, button: HTMLButtonElement): Promise<void> {
  await navigator.clipboard.writeText(text)
  const old = button.textContent
  button.textContent = 'Copied'
  setTimeout(() => { button.textContent = old }, 1200)
}

// ---------- state ----------

interface Picked { selector: string; label: string; role: string; tagName: string; tour: string | null; extTag: string | null; matches: number }
interface Draft { id: string; question: string; doneWhen: string; hint: string; hintEdited: boolean; steps: RecordedStep[] }

const state = {
  tabId: null as number | null,
  url: '',
  origin: null as string | null,
  settings: { ...DEFAULT_SETTINGS } as Settings,
  enabled: false,
  status: null as TabStatus | null,
  site: { tags: [], goals: [] } as SiteData,
  config: null as ServerConfig | null,
  picked: null as Picked | null,
  draft: { id: '', question: '', doneWhen: '', hint: '', hintEdited: false, steps: [] } as Draft,
  recording: false,
  logs: [] as TourLog[]
}

const draftKey = (origin: string) => `draft:${origin}`

async function saveDraft(): Promise<void> {
  if (state.origin) await chrome.storage.session.set({ [draftKey(state.origin)]: state.draft })
}

async function tab<T = TabStatus>(command: TabCommand): Promise<T> {
  if (state.tabId == null) throw new Error('No tab.')
  return bg<T>({ type: 'command', tabId: state.tabId, command })
}

// ---------- tabs ----------

function selectTab(name: string): void {
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)))
  document.querySelectorAll<HTMLElement>('.panel').forEach(p => { p.hidden = p.id !== `tab-${name}` })
  void chrome.storage.session.set({ panelTab: name })
}
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach(b => b.addEventListener('click', () => selectTab(b.dataset.tab ?? 'connect')))

// ---------- site header ----------

function renderSite(): void {
  const dot = $('site-dot')
  // Without access to the tab Chrome hides its address: not the same as a page Klavoz cannot run on.
  $('site-origin').textContent = state.origin ?? (state.url ? 'Not a web page' : 'Site not read yet')
  $('site-pill').title = state.url
  dot.className = `dot ${state.enabled ? (state.status?.klavoz ? 'on' : 'warn') : ''}`
  const info = $('site-info')
  const enable = $<HTMLButtonElement>('enable')
  const disable = $<HTMLButtonElement>('disable')
  if (!state.origin) {
    info.textContent = state.url
      ? 'Open your app (an http or https page) in this tab.'
      : 'Open your app in this tab, then click the Klavoz button in the Chrome toolbar so the panel can see which site it is.'
    enable.hidden = true
    disable.hidden = true
    return
  }
  enable.hidden = state.enabled
  disable.hidden = !state.enabled
  if (!state.enabled) {
    info.textContent = `Klavoz is off on ${state.origin}. Enabling asks Chrome for access to this site only.`
  } else if (state.status?.error) {
    info.textContent = `Enabled on ${state.origin}. ${state.status.error}`
  } else {
    const tags = state.status ? ` ${state.status.tagsApplied} tagged element(s) on this page.` : ''
    info.textContent = `Enabled on ${state.origin}.${tags}`
  }
  $('tags-applied').textContent = state.status ? `${state.status.tagsApplied} element(s) tagged on this page` : ''
}

async function refreshStatus(): Promise<void> {
  state.status = null
  if (state.enabled && state.tabId != null) {
    try {
      state.status = await tab<TabStatus>({ cmd: 'status' })
      $<HTMLInputElement>('launcher').checked = state.status.launcher
      state.recording = state.status.recording
    } catch (err) {
      state.status = null
      showResult('site-result', errorText(err), 'err')
    }
  }
  renderSite()
  renderRecordButtons()
}

async function refreshTab(): Promise<void> {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true })
  const changedOrigin = originOf(t?.url) !== state.origin || t?.id !== state.tabId
  state.tabId = t?.id ?? null
  state.url = t?.url ?? ''
  state.origin = originOf(t?.url)
  state.enabled = !!state.origin && (await loadEnabledOrigins()).includes(state.origin)
  if (changedOrigin) {
    state.picked = null
    state.recording = false
    showResult('site-result', '')
    if (state.origin) {
      state.site = await loadSite(state.origin)
      const got = await chrome.storage.session.get(draftKey(state.origin))
      state.draft = (got[draftKey(state.origin)] as Draft | undefined) ?? { id: '', question: '', doneWhen: '', hint: '', hintEdited: false, steps: [] }
    } else {
      state.site = { tags: [], goals: [] }
    }
    fillDraftInputs()
    renderRecord()
  }
  state.logs = state.tabId != null ? await loadLog(state.tabId) : []
  renderWatch()
  await refreshStatus()
}

// ---------- Connect ----------

function fillSettings(): void {
  const s = state.settings
  $<HTMLInputElement>('server').value = s.server
  $<HTMLInputElement>('key').value = s.key
  $<KlzSelect>('mode').value = s.mode
  $<KlzSelect>('try-mode').value = s.mode
  $<HTMLInputElement>('locale').value = s.locale
  $<HTMLInputElement>('debug').checked = s.debug
}

function readSettings(): Settings {
  return {
    server: normalizeServer($<HTMLInputElement>('server').value) || DEFAULT_SETTINGS.server,
    key: $<HTMLInputElement>('key').value.trim(),
    mode: $<KlzSelect>('mode').value as TourMode,
    locale: $<HTMLInputElement>('locale').value.trim(),
    debug: $<HTMLInputElement>('debug').checked
  }
}

function headers(key: string): HeadersInit {
  return key ? { Authorization: `Bearer ${key}` } : {}
}

async function loadConfig(): Promise<ServerConfig> {
  const s = state.settings
  const res = await fetch(`${normalizeServer(s.server)}/v1/config`, { headers: headers(s.key) })
  if (!res.ok) throw new Error(`GET /v1/config: ${res.status} ${res.statusText}`)
  const config = await res.json().catch(() => null) as ServerConfig | null
  if (!config?.models || !config.features) throw new Error('something else answers there, not a Klavoz server. Check the address and the port.')
  state.config = config
  renderModels()
  return config
}

function renderModels(): void {
  const c = state.config
  $<KlzSelect>('model').setOptions([
    { value: '', label: 'Server default', note: c ? c.tourModel || c.defaultModel : undefined },
    ...(c?.models ?? []).map(m => ({ value: m.id, label: m.label, note: m.price ? `$${m.price.input} in, $${m.price.output} out per million tokens` : undefined }))
  ])
}

/** Asks Chrome for the server origin so the side panel and the background can call it without CORS. Must run in the click. */
function requestServerAccess(server: string): Promise<boolean> {
  try {
    return chrome.permissions.request({ origins: [originPattern(new URL(server).origin)] })
  } catch {
    return Promise.resolve(false)
  }
}

$('save').addEventListener('click', () => {
  const s = readSettings()
  const granted = requestServerAccess(s.server)
  void (async () => {
    try {
      const ok = await granted
      state.settings = s
      await saveSettings(s)
      await saveAdminKey($<HTMLInputElement>('admin-key').value.trim())
      fillSettings()
      showResult('conn-result', ok ? 'Saved.' : 'Saved. Without access to the server origin, requests go from the page and the server must allow its origin (CORS).', ok ? 'ok' : 'info')
      void refreshStatus()
    } catch (err) {
      showResult('conn-result', errorText(err), 'err')
    }
  })()
})

$('test').addEventListener('click', () => {
  const s = readSettings()
  const granted = requestServerAccess(s.server)
  void (async () => {
    await granted.catch(() => false)
    state.settings = { ...state.settings, server: s.server, key: s.key }
    showResult('conn-result', 'Connecting...')
    try {
      const c = await loadConfig()
      const models = c.models.map(m => m.label || m.id).join(', ') || 'none'
      const lines = [
        `Connected${c.app?.name ? ` to ${c.app.name}` : ''}.`,
        `Tours: ${c.features.tour ? 'on' : 'off'} · chat: ${c.features.chat ? 'on' : 'off'}`,
        `Tour model: ${c.tourModel || c.defaultModel}`,
        `Models: ${models}`
      ]
      showResult('conn-result', lines.join('\n'), 'ok')
    } catch (err) {
      showResult('conn-result', `Could not reach ${s.server}: ${errorText(err)}`, 'err')
    }
  })()
})

$('enable').addEventListener('click', () => {
  if (!state.origin || state.tabId == null) return
  const origin = state.origin
  const tabId = state.tabId
  const granted = chrome.permissions.request({ origins: [originPattern(origin)] })
  void (async () => {
    try {
      if (!(await granted)) {
        showResult('site-result', 'Chrome access to this site was not granted.', 'err')
        return
      }
      state.status = await bg<TabStatus>({ type: 'enable', tabId, origin })
      state.enabled = true
      showResult('site-result', state.status.error ?? 'Klavoz is running on this page.', state.status.error ? 'err' : 'ok')
      renderSite()
    } catch (err) {
      showResult('site-result', errorText(err), 'err')
    }
  })()
})

$('disable').addEventListener('click', () => {
  if (!state.origin || state.tabId == null) return
  void bg({ type: 'disable', tabId: state.tabId, origin: state.origin }).then(() => {
    state.enabled = false
    state.status = null
    showResult('site-result', 'Disabled. Tags and goals recorded for this site are kept.')
    renderSite()
  }, err => showResult('site-result', errorText(err), 'err'))
})

// ---------- Try ----------

$('start').addEventListener('click', () => {
  const goal = $<HTMLTextAreaElement>('goal').value.trim()
  if (!goal) {
    showResult('try-result', 'Type a goal first.', 'err')
    return
  }
  showResult('try-result', '')
  $('try-live').replaceChildren(h('p', { class: 'hint' }, 'Reading the screen...'))
  tab({ cmd: 'startTour', goal, model: $<KlzSelect>('model').value || undefined })
    .then(() => { void refreshStatus() }, err => showResult('try-result', errorText(err), 'err'))
})

$('stop').addEventListener('click', () => {
  tab({ cmd: 'stopTour' }).catch(err => showResult('try-result', errorText(err), 'err'))
})

$<KlzSelect>('try-mode').addEventListener('change', e => {
  const mode = (e.target as KlzSelect).value as TourMode
  state.settings = { ...state.settings, mode }
  $<KlzSelect>('mode').value = mode
  // Saving the setting recreates the instance on the page with the new mode when no tour runs.
  void saveSettings(state.settings)
  tab({ cmd: 'setMode', mode }).catch(() => { /* not enabled */ })
})

$<HTMLInputElement>('launcher').addEventListener('change', e => {
  const on = (e.target as HTMLInputElement).checked
  tab({ cmd: 'launcher', on }).catch(err => {
    ;(e.target as HTMLInputElement).checked = false
    showResult('try-result', errorText(err), 'err')
  })
})

function renderLive(ev: ExtEvent): void {
  const live = $('try-live')
  if (ev.kind === 'tour:start') {
    live.replaceChildren(h('p', { class: 'hint' }, `Tour started: ${ev.goal}`))
  } else if (ev.kind === 'tour:step') {
    const m = ev.step.metrics
    const about = ev.mode === 'recorded' ? 'Recording, no AI' : null
    live.replaceChildren(
      h('div', { class: 'bubble' },
        h('div', { class: 'meta' }, `Step ${ev.number} · ${ev.mode} · wait for ${ev.step.waitFor}`),
        h('div', {}, ev.step.text),
        h('div', { class: 'meta' },
          about ?? `Target: ${ev.targetLabel ?? ev.step.target ?? 'none'}${m.inventedTarget ? ' (invented)' : ''} · screen ${fmtMs(ev.screenMs)} · model ${fmtMs(m.modelMs)} · ${m.inputTokens ?? '-'}/${m.outputTokens ?? '-'} tokens · ${fmtCost(m.cost)}`))
    )
  } else if (ev.kind === 'tour:end') {
    live.append(h('p', { class: 'hint' }, `Ended: ${ev.outcome}${ev.goalReached ? ', goal reached' : ''} after ${ev.steps} step(s).`))
  } else if (ev.kind === 'tour:error') {
    live.append(h('p', { class: 'result err' }, ev.message))
  }
}

// ---------- Record: tags ----------

const pickButton = $<HTMLButtonElement>('pick')
let picking = false

function setPicking(on: boolean): void {
  picking = on
  pickButton.textContent = on ? 'Stop picking' : 'Pick an element'
  pickButton.classList.toggle('active', on)
}

pickButton.addEventListener('click', () => {
  const on = !picking
  if (on && state.recording) {
    showResult('goal-result', 'Stop recording the goal before tagging.', 'err')
    return
  }
  tab({ cmd: 'pick', on }).then(() => setPicking(on), err => showResult('site-result', errorText(err), 'err'))
  if (on) selectTab('record')
})

function showPicked(p: Picked): void {
  state.picked = p
  const existing = state.site.tags.find(t => t.selector === p.selector || (p.extTag !== null && t.name === p.extTag))
  const names = state.site.tags.filter(t => t !== existing).map(t => t.name)
  $('picked-label').textContent = `${p.label}  (${p.role})`
  $<HTMLInputElement>('picked-name').value = existing?.name ?? p.tour ?? suggestTagName(p.label, names, p.role)
  $<HTMLInputElement>('picked-selector').value = p.selector
  const notes: string[] = []
  if (p.tour && !existing) notes.push(`The app already tags this element as data-tour="${p.tour}".`)
  if (p.matches !== 1) notes.push(`The selector matches ${p.matches} elements; each gets the same name.`)
  if (existing) notes.push('Already tagged; saving renames it.')
  $('picked-note').textContent = notes.join(' ')
  $('picked').hidden = false
  $<HTMLInputElement>('picked-name').focus()
}

$('picked').addEventListener('submit', e => {
  e.preventDefault()
  if (!state.picked || !state.origin) return
  const name = $<HTMLInputElement>('picked-name').value.trim()
  const selector = $<HTMLInputElement>('picked-selector').value.trim()
  if (!isValidTagName(name)) {
    $('picked-note').textContent = 'Use lowercase letters, digits and dashes, starting with a letter.'
    return
  }
  const replaced = state.picked.extTag
  const tags = state.site.tags.filter(t => t.selector !== selector && t.name !== name && t.name !== replaced)
  tags.push({ name, selector, label: state.picked.label, role: state.picked.role, tagName: state.picked.tagName, createdAt: Date.now() })
  state.site = { ...state.site, tags }
  state.picked = null
  $('picked').hidden = true
  void saveSite(state.origin, state.site).then(() => setTimeout(() => void refreshStatus(), 150))
  renderRecord()
})

$('picked-cancel').addEventListener('click', () => {
  state.picked = null
  $('picked').hidden = true
})
$('picked-flash').addEventListener('click', () => {
  tab({ cmd: 'highlight', selector: $<HTMLInputElement>('picked-selector').value.trim() }).catch(() => { /* ignore */ })
})

function renderTags(): void {
  const list = $('tag-list')
  list.replaceChildren(...state.site.tags.map(t => h('li', {},
    h('div', { class: 'main' },
      h('div', { class: 'name' }, t.name),
      h('div', { class: 'sub-text', title: t.selector }, `${t.label} · ${t.selector}`)),
    h('button', { class: 'link', onclick: () => { tab({ cmd: 'highlight', selector: t.selector }).catch(() => { /* ignore */ }) } }, 'Show'),
    h('button', {
      class: 'link',
      onclick: () => {
        if (!state.origin) return
        state.site = { ...state.site, tags: state.site.tags.filter(x => x !== t) }
        void saveSite(state.origin, state.site).then(() => setTimeout(() => void refreshStatus(), 150))
        renderRecord()
      }
    }, 'Remove')
  )))
}

// ---------- Record: goals ----------

function fillDraftInputs(): void {
  $<HTMLInputElement>('goal-id').value = state.draft.id
  $<HTMLInputElement>('goal-question').value = state.draft.question
  $<HTMLInputElement>('goal-done').value = state.draft.doneWhen
  $<HTMLTextAreaElement>('rec-hint').value = state.draft.hintEdited ? state.draft.hint : hintFromSteps(state.draft.steps)
}

function renderRecordButtons(): void {
  $('rec-start').hidden = state.recording
  $('rec-stop').hidden = !state.recording
}

function renderSteps(): void {
  $('play-draft').hidden = !state.draft.steps.length
  $('rec-steps').replaceChildren(...state.draft.steps.map((s, i) => h('li', {},
    h('span', {}, s.label), ' ', h('span', { class: 'route' }, s.route),
    h('button', {
      class: 'link',
      onclick: () => {
        state.draft.steps.splice(i, 1)
        if (!state.draft.hintEdited) $<HTMLTextAreaElement>('rec-hint').value = hintFromSteps(state.draft.steps)
        void saveDraft()
        renderSteps()
      }
    }, 'Remove'))))
}

function renderGoals(): void {
  $('goal-list').replaceChildren(...state.site.goals.map(g => {
    const hint = buildGoalHint(g)
    return h('li', {},
      h('div', { class: 'main' },
        h('div', { class: 'name' }, g.id),
        h('div', { class: 'sub-text', title: hint.hint }, hint.hint || '(no steps)'),
        h('div', { class: 'count' }, `match: ${(hint.match ?? []).join(', ') || '-'}`)),
      h('button', {
        class: 'link',
        onclick: () => {
          state.draft = { id: g.id, question: g.question, doneWhen: g.doneWhen ?? '', hint: g.hint ?? '', hintEdited: !!g.hint, steps: [...g.steps] }
          fillDraftInputs()
          renderSteps()
          void saveDraft()
        }
      }, 'Edit'),
      h('button', {
        class: 'link',
        onclick: () => {
          if (!state.origin) return
          state.site = { ...state.site, goals: state.site.goals.filter(x => x !== g) }
          void saveSite(state.origin, state.site)
          renderRecord()
        }
      }, 'Remove'))
  }))
}

function renderExport(): void {
  $<HTMLTextAreaElement>('export-config').value = state.site.goals.length ? configSnippet(state.site.goals) : ''
  $<HTMLTextAreaElement>('export-tags').value = tagsSnippet(state.site.tags)
}

function renderRecord(): void {
  renderTags()
  renderSteps()
  renderGoals()
  renderExport()
  renderRecordButtons()
  renderPlay()
}

for (const id of ['goal-id', 'goal-question', 'goal-done']) {
  $<HTMLInputElement>(id).addEventListener('input', () => {
    state.draft.id = $<HTMLInputElement>('goal-id').value.trim()
    state.draft.question = $<HTMLInputElement>('goal-question').value
    state.draft.doneWhen = $<HTMLInputElement>('goal-done').value
    void saveDraft()
  })
}
$<HTMLInputElement>('goal-question').addEventListener('blur', () => {
  if (!state.draft.id && state.draft.question.trim()) {
    state.draft.id = suggestGoalId(state.draft.question)
    $<HTMLInputElement>('goal-id').value = state.draft.id
    void saveDraft()
  }
})
$<HTMLTextAreaElement>('rec-hint').addEventListener('input', e => {
  const v = (e.target as HTMLTextAreaElement).value
  state.draft.hint = v
  state.draft.hintEdited = v.trim() !== '' && v !== hintFromSteps(state.draft.steps)
  void saveDraft()
})

$('rec-start').addEventListener('click', () => {
  if (picking) tab({ cmd: 'pick', on: false }).then(() => setPicking(false), () => { /* ignore */ })
  tab({ cmd: 'recordGoal', on: true }).then(() => {
    state.recording = true
    renderRecordButtons()
    showResult('goal-result', 'Recording: click through the steps on the page. Esc or Stop ends it.')
  }, err => showResult('goal-result', errorText(err), 'err'))
})

$('rec-stop').addEventListener('click', () => {
  tab({ cmd: 'recordGoal', on: false }).finally(() => {
    state.recording = false
    renderRecordButtons()
    showResult('goal-result', '')
  }).catch(() => { /* page gone */ })
})

$('goal-save').addEventListener('click', () => {
  if (!state.origin) return
  const id = slugify(state.draft.id || suggestGoalId(state.draft.question), 8)
  if (!id) {
    showResult('goal-result', 'Give the goal an id.', 'err')
    return
  }
  if (!state.draft.steps.length && !state.draft.hint.trim()) {
    showResult('goal-result', 'Record the steps or write a hint first.', 'err')
    return
  }
  const rec: GoalRecording = {
    id,
    question: state.draft.question.trim(),
    steps: state.draft.steps,
    doneWhen: state.draft.doneWhen.trim() || undefined,
    hint: state.draft.hintEdited ? state.draft.hint.trim() : undefined,
    createdAt: Date.now()
  }
  const goals = state.site.goals.filter(g => g.id !== id)
  goals.push(rec)
  state.site = { ...state.site, goals }
  void saveSite(state.origin, state.site)
  state.draft = { id: '', question: '', doneWhen: '', hint: '', hintEdited: false, steps: [] }
  void saveDraft()
  fillDraftInputs()
  renderRecord()
  showResult('goal-result', `Saved goal ${id}. Play it in the Watch tab.`, 'ok')
})

$('goal-discard').addEventListener('click', () => {
  state.draft = { id: '', question: '', doneWhen: '', hint: '', hintEdited: false, steps: [] }
  void saveDraft()
  fillDraftInputs()
  renderSteps()
  showResult('goal-result', '')
})

function addRecordedStep(step: RecordedStep): void {
  const last = state.draft.steps[state.draft.steps.length - 1]
  if (last && last.selector === step.selector && last.route === step.route) return
  state.draft.steps.push(step)
  if (!state.draft.hintEdited) $<HTMLTextAreaElement>('rec-hint').value = hintFromSteps(state.draft.steps)
  void saveDraft()
  renderSteps()
}

$('copy-config').addEventListener('click', e => void copy($<HTMLTextAreaElement>('export-config').value, e.currentTarget as HTMLButtonElement))
$('copy-tags').addEventListener('click', e => void copy($<HTMLTextAreaElement>('export-tags').value, e.currentTarget as HTMLButtonElement))
$('download').addEventListener('click', () => {
  if (!state.origin) return
  const blob = new Blob([exportJson(state.origin, state.site.tags, state.site.goals)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const host = new URL(state.origin).host.replace(/[^a-z0-9.-]/gi, '_')
  const a = h('a', { href: url, download: `klavoz-${host}.json` })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

// ---------- Watch ----------

function runFromWatch(command: TabCommand): void {
  showResult('play-result', '')
  tab(command).then(() => { void refreshStatus() }, err => showResult('play-result', errorText(err), 'err'))
}

/** The recorded goals, to play on the page. */
function renderPlay(): void {
  $('play-draft').hidden = !state.draft.steps.length
  const list = $('play-list')
  if (!state.site.goals.length) {
    list.replaceChildren(h('li', {}, h('div', { class: 'main' }, 'No recorded goals on this site yet. Record one in the Record tab.')))
    return
  }
  list.replaceChildren(...state.site.goals.map(g => h('li', {},
    h('div', { class: 'main' },
      h('div', { class: 'name' }, g.id),
      h('div', { class: 'sub-text', title: g.question }, g.question || hintFromSteps(g.steps)),
      h('div', { class: 'count' }, `${g.steps.length} recorded step(s)`)),
    h('button', { class: 'small primary', disabled: !g.steps.length, onclick: () => runFromWatch({ cmd: 'play', goalId: g.id }) }, 'Play'),
    h('button', { class: 'small', onclick: () => runFromWatch({ cmd: 'startTour', ...liveTourOf(g), model: $<KlzSelect>('model').value || undefined }) }, 'AI tour'))))
}

function badge(log: TourLog): HTMLElement {
  if (log.error) return h('span', { class: 'badge err' }, 'error')
  if (!log.end) return h('span', { class: 'badge run' }, 'running')
  const good = log.end.goalReached || log.end.outcome === 'done' || log.end.outcome === 'goal'
  return h('span', { class: `badge ${good ? 'ok' : ''}` }, `${log.end.outcome}${log.end.goalReached ? ' · goal reached' : ''}`)
}

function renderWatch(): void {
  const box = $('tours')
  if (!state.logs.length) {
    box.replaceChildren(h('p', { class: 'hint' }, 'No tours yet. Start one in the Try tab or from your app.'))
    return
  }
  box.replaceChildren(...state.logs.map(log => {
    const t = tourTotals(log)
    return h('div', { class: 'tour' },
      h('div', { class: 'tour-head' },
        h('div', { class: 'tour-goal' }, log.goal || '(goal unknown)'),
        h('div', { class: 'tour-meta' },
          badge(log),
          h('span', {}, fmtTime(log.startedAt)),
          h('span', {}, `${log.steps.length} step(s)`),
          ...(log.steps[0]?.mode === 'recorded' ? [h('span', {}, 'recording, no AI')] : [
            h('span', {}, `model ${fmtMs(t.modelMs)}`),
            h('span', {}, `screen ${fmtMs(t.screenMs)}`),
            h('span', {}, `${t.inputTokens}/${t.outputTokens} tokens`),
            h('span', {}, fmtCost(t.cost))]),
          t.invented ? h('span', { class: 'warn' }, `${t.invented} invented target(s)`) : null),
        log.error ? h('div', { class: 'result err' }, log.error) : null),
      ...log.steps.map(s => h('div', { class: 'step' },
        h('div', { class: 'step-top' },
          h('span', { class: 'step-n' }, String(s.number)),
          h('span', { class: 'step-text' }, s.text)),
        s.mode === 'recorded' ? h('div', { class: 'step-meta' }, h('span', {}, `outcome: ${s.outcome ?? (s.done ? 'done' : '…')}`)) : h('div', { class: 'step-meta' },
          h('span', {}, `target: ${s.targetLabel ?? '-'}${s.target ? ` (${s.target})` : ''}`),
          h('span', {}, `wait: ${s.waitFor}`),
          h('span', {}, `outcome: ${s.outcome ?? (s.done ? 'done' : '…')}`),
          h('span', {}, s.mode),
          h('span', {}, `${s.elements} el`),
          h('span', {}, `screen ${fmtMs(s.screenMs)}`),
          h('span', {}, `model ${fmtMs(s.metrics.modelMs)}`),
          h('span', {}, `${s.metrics.inputTokens ?? '-'}/${s.metrics.outputTokens ?? '-'} tok`),
          h('span', {}, fmtCost(s.metrics.cost)),
          h('span', {}, s.metrics.model),
          s.metrics.inventedTarget ? h('span', { class: 'warn' }, 'invented target') : null))))
  }))
}

$('clear-log').addEventListener('click', () => {
  if (state.tabId == null) return
  void bg({ type: 'clearLog', tabId: state.tabId }).then(() => {
    state.logs = []
    renderWatch()
  })
})

$('stats-load').addEventListener('click', () => {
  void (async () => {
    const box = $('stats')
    const adminKey = (await loadAdminKey()) || $<HTMLInputElement>('admin-key').value.trim()
    if (!adminKey) {
      box.replaceChildren(h('div', { class: 'result err' }, 'Set the admin key in the Connect tab.'))
      return
    }
    box.replaceChildren(h('p', { class: 'hint' }, 'Loading...'))
    try {
      const res = await fetch(`${normalizeServer(state.settings.server)}/v1/tour/stats`, { headers: headers(adminKey) })
      if (!res.ok) throw new Error(`GET /v1/tour/stats: ${res.status} ${res.statusText}`)
      const stats = (await res.json()) as TourStats[]
      if (!stats.length) {
        box.replaceChildren(h('p', { class: 'hint' }, 'No tours recorded on the server yet.'))
        return
      }
      const rows: [string, (s: TourStats) => string][] = [
        ['Started', s => String(s.started)],
        ['Finished', s => String(s.finished)],
        ['Goal reached', s => String(s.goalReached)],
        ['Completion', s => `${Math.round(s.completionRate * 100)}%`],
        ['Steps', s => String(s.steps)],
        ['Shown without a model', s => String(s.replayed ?? 0)],
        ['Invalid targets', s => String(s.invalidTargets)],
        ['Failures', s => String(s.failures)],
        ['Avg model', s => fmtMs(s.averageModelMs)],
        ['Avg screen', s => fmtMs(s.averageScreenMs)],
        ['Input tokens', s => s.inputTokens.toLocaleString()],
        ['Output tokens', s => s.outputTokens.toLocaleString()],
        ['Cost', s => fmtCost(s.cost)]
      ]
      box.replaceChildren(h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, ''), ...stats.map(s => h('th', { class: 'num' }, s.mode)))),
        h('tbody', {}, ...rows.map(([name, f]) => h('tr', {}, h('td', {}, name), ...stats.map(s => h('td', { class: 'num' }, f(s))))))))
    } catch (err) {
      box.replaceChildren(h('div', { class: 'result err' }, errorText(err)))
    }
  })()
})

$('goals-load').addEventListener('click', () => {
  void (async () => {
    const box = $('goals-report')
    const adminKey = (await loadAdminKey()) || $<HTMLInputElement>('admin-key').value.trim()
    if (!adminKey) {
      box.replaceChildren(h('div', { class: 'result err' }, 'Set the admin key in the Connect tab.'))
      return
    }
    box.replaceChildren(h('p', { class: 'hint' }, 'Loading...'))
    try {
      const res = await fetch(`${normalizeServer(state.settings.server)}/v1/tour/goals?missed=1&limit=50`, { headers: headers(adminKey) })
      if (res.status === 404) throw new Error('This server has no question report yet: update @klavoz/server to 0.4 or later.')
      if (!res.ok) throw new Error(`GET /v1/tour/goals: ${res.status} ${res.statusText}`)
      const goals = (await res.json()) as GoalReport[]
      if (!goals.length) {
        box.replaceChildren(h('p', { class: 'hint' }, 'Every question asked so far was answered.'))
        return
      }
      box.replaceChildren(h('ul', { class: 'list' }, ...goals.map(g => h('li', { class: 'goal-row' },
        h('div', { class: 'goal-text' }, g.goal),
        h('div', { class: 'hint' }, `${g.asked - g.reached} of ${g.asked} did not get there` +
          (g.stoppedOn[0] ? ` · stopped on ${g.stoppedOn[0].route}` : '') +
          (Object.keys(g.endings).length ? ` · ${Object.entries(g.endings).map(([k, v]) => `${k} ${v}`).join(', ')}` : '')),
        g.lastStep ? h('div', { class: 'hint' }, `Last step: ${g.lastStep}`) : null))))
    } catch (err) {
      box.replaceChildren(h('div', { class: 'result err' }, errorText(err)))
    }
  })()
})

// ---------- events ----------

chrome.runtime.onMessage.addListener((msg: BackgroundMessage | PanelMessage, sender) => {
  if (msg?.type === 'panel:refresh') {
    void refreshTab()
    return false
  }
  if (msg?.type !== 'event' || sender.tab?.id !== state.tabId) return false
  const ev = msg.event
  switch (ev.kind) {
    case 'ready':
      void refreshStatus()
      break
    case 'picked':
      setPicking(false)
      void tab({ cmd: 'pick', on: false }).catch(() => { /* ignore */ })
      selectTab('record')
      showPicked(ev)
      break
    case 'pick:end':
      setPicking(false)
      break
    case 'recorded':
      addRecordedStep(ev.step)
      break
    case 'record:end':
      state.recording = false
      renderRecordButtons()
      showResult('goal-result', '')
      break
    default:
      if (ev.kind.startsWith('tour:')) renderLive(ev)
  }
  return false
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && state.tabId != null && logKey(state.tabId) in changes) {
    state.logs = (changes[logKey(state.tabId)].newValue as TourLog[] | undefined) ?? []
    renderWatch()
  }
  if (area === 'local' && state.origin && siteKey(state.origin) in changes) {
    const v = changes[siteKey(state.origin)].newValue as SiteData | undefined
    state.site = { tags: v?.tags ?? [], goals: v?.goals ?? [] }
    renderRecord()
  }
})

chrome.tabs.onActivated.addListener(() => void refreshTab())
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (tabId === state.tabId && (info.url || info.status === 'complete')) void refreshTab()
})
chrome.windows?.onFocusChanged.addListener(() => void refreshTab())

// ---------- start ----------

void (async () => {
  state.settings = await loadSettings()
  fillSettings()
  $<HTMLInputElement>('admin-key').value = await loadAdminKey()
  const got = await chrome.storage.session.get('panelTab')
  selectTab(typeof got.panelTab === 'string' ? got.panelTab : 'connect')
  await refreshTab()
  loadConfig().catch(() => { /* not connected yet */ })
})()
