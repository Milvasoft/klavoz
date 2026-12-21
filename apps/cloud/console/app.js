// Klavoz Cloud console: plain JavaScript, no build. Every text from the server goes in with textContent.
'use strict'

const TOKEN = 'klavoz-cloud-token'
const main = document.getElementById('main')
let me = null

// ---------- helpers ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c))
  return el
}

async function call(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${sessionStorage.getItem(TOKEN) || ''}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401) { signOut(); throw new Error('Signed out.') }
  if (!res.ok) { const e = new Error(data.error || `Error ${res.status}`); e.data = data; throw e }
  return data
}

let toastTimer
function toast(text, error) {
  const t = document.getElementById('toast')
  t.textContent = text
  t.className = error ? 'toast error' : 'toast'
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { t.hidden = true }, 3500)
}

/** A label with the "i" before it; the help text shows on hover and on focus. */
function label(text, help, forId) {
  return h('div', { class: 'field-label' },
    help ? h('span', { class: 'info', tabindex: '0', role: 'img', 'aria-label': `About ${text}: ${help}` }, 'i', h('span', { class: 'tip', 'aria-hidden': 'true' }, help)) : null,
    h('label', { for: forId }, text))
}

let ids = 0
function field(text, help, control) {
  // A dropdown is labelled through its button.
  const target = control.control || control
  const id = target.id || `f${++ids}`
  target.id = id
  return h('div', { class: 'field' }, label(text, help, id), control)
}

/** A dropdown instead of <select>: a button that opens a listbox. */
function dropdown(options, value, onChange, tour) {
  let current = value
  const wrap = h('div', { class: 'select' })
  const text = () => (options.find(o => o.value === current) || { label: 'Choose…' }).label
  const button = h('button', { type: 'button', class: 'select-button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'data-tour': tour }, text())
  const list = h('ul', { class: 'select-list', role: 'listbox', tabindex: '-1', hidden: true })
  let active = 0
  const close = () => { list.hidden = true; button.setAttribute('aria-expanded', 'false') }
  const pick = v => { current = v; button.textContent = text(); close(); button.focus(); onChange && onChange(v); render() }
  const render = () => {
    list.replaceChildren(...options.map((o, i) => h('li', {
      role: 'option', id: `${button.id || 'dd'}-${i}`, 'aria-selected': String(o.value === current), class: i === active ? 'active' : '',
      onclick: () => pick(o.value)
    }, o.label)))
  }
  const open = () => {
    active = Math.max(0, options.findIndex(o => o.value === current))
    render()
    list.hidden = false
    button.setAttribute('aria-expanded', 'true')
  }
  button.addEventListener('click', () => (list.hidden ? open() : close()))
  button.addEventListener('keydown', e => {
    if (list.hidden && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return open() }
    if (list.hidden) return
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(options.length - 1, active + 1); render() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); render() }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(options[active].value) }
  })
  document.addEventListener('click', e => { if (!wrap.contains(e.target)) close() })
  wrap.append(button, list)
  wrap.value = () => current
  wrap.control = button
  return wrap
}

/** A yes/no setting as one full-width switch row. */
function switchRow(text, value, tour) {
  const row = h('button', { type: 'button', role: 'switch', class: 'switch-row', 'aria-checked': String(!!value), 'data-tour': tour }, h('span', {}, text), h('span', { class: 'track', 'aria-hidden': 'true' }))
  row.addEventListener('click', () => row.setAttribute('aria-checked', String(row.getAttribute('aria-checked') !== 'true')))
  row.value = () => row.getAttribute('aria-checked') === 'true'
  return row
}

/** Origins as chips, with a field to add one. */
function originsEditor(list) {
  const items = [...list]
  const chips = h('div', { class: 'chips' })
  const input = h('input', { type: 'text', placeholder: 'https://app.example.com', 'data-tour': 'settings-origin-input' })
  const draw = () => chips.replaceChildren(...(items.length ? items.map((o, i) => h('span', { class: 'chip' }, o,
    h('button', { type: 'button', 'aria-label': `Remove ${o}`, onclick: () => { items.splice(i, 1); draw() } }, '×'))) : [h('span', { class: 'muted' }, 'No origin yet: browsers cannot call this project.')]))
  const add = () => {
    const v = input.value.trim().replace(/\/+$/, '')
    if (v && !items.includes(v)) items.push(v)
    input.value = ''
    draw()
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add() } })
  draw()
  const box = h('div', {}, chips, h('div', { class: 'chip-add' }, input, h('button', { type: 'button', class: 'secondary', onclick: add, 'data-tour': 'settings-origin-add' }, 'Add')))
  box.id = 'origins'
  box.value = () => { if (input.value.trim()) add(); return items }
  return box
}

const money = n => `$${(n || 0).toFixed(n > 0 && n < 1 ? 4 : 2)}`
const num = n => Math.round(n || 0).toLocaleString()

// ---------- pages ----------

function signOut() {
  sessionStorage.removeItem(TOKEN)
  me = null
  location.hash = '#/login'
}

function loginPage() {
  const token = h('input', { type: 'password', autocomplete: 'current-password', 'data-tour': 'login-token' })
  const form = h('form', { class: 'card login', 'data-tour-scope': 'login' },
    h('h1', {}, 'Sign in'),
    field('Token or admin key', 'The operator signs in with KLAVOZ_CLOUD_OPERATOR_TOKEN; a project owner with the project\'s admin key (ak_…).', token),
    h('div', { class: 'actions' }, h('button', { type: 'submit', 'data-tour': 'login-submit' }, 'Sign in')))
  form.addEventListener('submit', async e => {
    e.preventDefault()
    sessionStorage.setItem(TOKEN, token.value.trim())
    try {
      me = await call('/me')
      location.hash = me.role === 'operator' ? '#/projects' : `#/p/${me.projectId}/settings`
    } catch (err) { toast(err.message === 'Signed out.' ? 'That token is not valid.' : err.message, true) }
  })
  return [form]
}

async function projectsPage() {
  if (me.role !== 'operator') { location.hash = `#/p/${me.projectId}/settings`; return [] }
  const list = await call('/projects')
  const rows = list.map(p => h('tr', {},
    h('td', {}, h('a', { href: `#/p/${p.id}/settings` }, p.name), p.disabled ? [' ', h('span', { class: 'badge off' }, 'stopped')] : null),
    h('td', {}, h('span', { class: 'badge' }, p.plan)),
    h('td', {}, `${num(p.usage.steps)}${p.effectiveQuota.steps ? ` / ${num(p.effectiveQuota.steps)}` : ''}`),
    h('td', {}, `${num(p.usage.chats)}${p.effectiveQuota.chats ? ` / ${num(p.effectiveQuota.chats)}` : ''}`),
    h('td', {}, `${money(p.usage.cloudCost)}${p.effectiveQuota.usd ? ` / ${money(p.effectiveQuota.usd)}` : ''}`)))
  return [
    h('h1', {}, 'Projects'),
    h('div', { class: 'card' }, list.length
      ? h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Plan', 'Tour steps', 'Chat answers', 'Cost'].map(t => h('th', {}, t)))), h('tbody', {}, rows))
      : h('p', { class: 'muted' }, 'No project yet.'),
    h('div', { class: 'actions' }, h('a', { class: 'button', href: '#/new', 'data-tour': 'projects-new' }, 'New project')))
  ]
}

function newProjectPage() {
  const name = h('input', { type: 'text', 'data-tour': 'new-project-name', required: true })
  const description = h('textarea', { 'data-tour': 'new-project-description' })
  const origins = originsEditor([])
  const form = h('form', { class: 'card', 'data-tour-scope': 'new-project' },
    field('App name', 'The name of the customer\'s app, as its users know it. The assistant uses it.', name),
    field('What the app does', 'A few sentences about the app and its main parts. It goes to the model with every request.', description),
    field('Allowed origins', 'The sites that may load the guide, such as https://app.example.com. Without one, browsers are refused.', origins),
    h('div', { class: 'actions' }, h('button', { type: 'submit', 'data-tour': 'new-project-create' }, 'Create project')))
  form.addEventListener('submit', async e => {
    e.preventDefault()
    try {
      const created = await call('/projects', 'POST', { name: name.value, app: { name: name.value, description: description.value }, allowedOrigins: origins.value() })
      main.replaceChildren(...createdPage(created))
    } catch (err) { toast(err.message, true) }
  })
  return [h('h1', {}, 'New project'), form]
}

function createdPage({ project, adminKey, snippet }) {
  return [
    h('h1', {}, `${project.name} is ready`),
    h('div', { class: 'card', role: 'alert' },
      h('h2', {}, 'Admin key'),
      h('p', {}, 'Give it to the project\'s owner: it signs in to this console. It is shown only now; rotate it in the settings if it is lost.'),
      h('code', { class: 'secret' }, adminKey)),
    h('div', { class: 'card' }, h('h2', {}, 'Install'), h('pre', { class: 'snippet' }, snippet.html)),
    h('div', { class: 'actions' }, h('a', { class: 'button', href: `#/p/${project.id}/settings` }, 'Open the project'))
  ]
}

function tabs(p, at) {
  const tab = (key, text, tour) => h('a', { href: `#/p/${p.id}/${key}`, role: 'tab', 'aria-selected': String(at === key), 'data-tour': tour }, text)
  return h('div', { class: 'tabs', role: 'tablist' },
    tab('settings', 'Settings', 'project-tab-settings'), tab('map', 'Map', 'project-tab-map'),
    tab('usage', 'Usage', 'project-tab-usage'), tab('install', 'Install', 'project-tab-install'))
}

async function settingsPage(id) {
  const [p, models] = await Promise.all([call(`/projects/${id}`), call('/models')])
  const operator = me.role === 'operator'
  const modelOptions = models.models.map(m => ({ value: m.id, label: `${m.label}${m.needsOwnKey ? ' (needs your own key)' : ''}` }))

  const name = h('input', { type: 'text', value: p.name, 'data-tour': 'settings-name' })
  const appName = h('input', { type: 'text', value: p.knowledge.app.name, 'data-tour': 'settings-app-name' })
  const description = h('textarea', { 'data-tour': 'settings-app-description' })
  description.value = p.knowledge.app.description
  const goals = h('textarea', { class: 'code', 'data-tour': 'settings-goals' })
  goals.value = JSON.stringify(p.knowledge.goals || [], null, 2)
  goals.classList.add('short')
  const origins = originsEditor(p.allowedOrigins)
  const chat = dropdown(modelOptions, p.models.chat, null, 'settings-model-chat')
  const tour = dropdown(modelOptions, p.models.tour, null, 'settings-model-tour')
  chat.control.id = 'model-chat'
  tour.control.id = 'model-tour'

  const plan = operator ? dropdown(Object.keys(models.plans).map(k => ({ value: k, label: k })), p.plan, null, 'settings-plan') : null
  const quotaInput = (k, tour) => h('input', { type: 'number', min: '0', step: k === 'usd' ? '0.01' : '1', value: p.quota && p.quota[k] !== undefined ? p.quota[k] : '', placeholder: `plan: ${p.effectiveQuota[k] ?? 'no limit'}`, 'data-tour': tour })
  const quota = operator ? { steps: quotaInput('steps', 'settings-quota-steps'), chats: quotaInput('chats', 'settings-quota-chats'), usd: quotaInput('usd', 'settings-quota-usd') } : null
  const disabled = operator ? switchRow('Stop this project (every request is refused)', p.disabled, 'settings-disabled') : null

  const save = async () => {
    let goalList
    try { goalList = JSON.parse(goals.value || '[]') } catch { return toast('The goals are not valid JSON.', true) }
    const body = {
      name: name.value, app: { name: appName.value, description: description.value }, goals: goalList,
      allowedOrigins: origins.value(), models: { chat: chat.value(), tour: tour.value() }
    }
    if (operator) {
      body.plan = plan.value()
      const q = {}
      for (const [k, input] of Object.entries(quota)) if (input.value !== '') q[k] = Number(input.value)
      body.quota = Object.keys(q).length ? q : null
      body.disabled = disabled.value()
    }
    try { await call(`/projects/${id}`, 'PATCH', body); toast('Saved.'); route() } catch (err) { toast(err.message, true) }
  }

  const rotate = async which => {
    const warn = which === 'public'
      ? 'The old public key stops working at once: every site with the old snippet stops until it is updated. Rotate?'
      : 'The old admin key stops working at once. Rotate?'
    if (!confirm(warn)) return
    try {
      const r = await call(`/projects/${id}/rotate`, 'POST', { key: which })
      if (which === 'admin') {
        main.replaceChildren(h('h1', {}, 'New admin key'), h('div', { class: 'card', role: 'alert' },
          h('p', {}, 'Shown only now. Sign in with it from now on.'), h('code', { class: 'secret' }, r.adminKey),
          h('div', { class: 'actions' }, h('a', { class: 'button', href: `#/p/${id}/settings` }, 'Back to the settings'))))
        if (me.role === 'owner') sessionStorage.setItem(TOKEN, r.adminKey)
      } else { toast('New public key made; update the snippet on the site.'); route() }
    } catch (err) { toast(err.message, true) }
  }

  const byokCard = () => {
    if (!models.byokProviders.length) return h('div', { class: 'card' }, h('h2', {}, 'Your own model key'), h('p', { class: 'muted' }, 'This server does not take own keys (no KLAVOZ_CLOUD_SECRET_KEY).'))
    const provider = dropdown(models.byokProviders.map(n => ({ value: n, label: n })), models.byokProviders[0], null, 'byok-provider')
    provider.control.id = 'byok-provider'
    const key = h('input', { type: 'password', autocomplete: 'off', 'data-tour': 'byok-key' })
    const set = Object.entries(p.byok || {})
    return h('div', { class: 'card' },
      h('h2', {}, 'Your own model key'),
      set.length ? h('ul', {}, set.map(([n, hint]) => h('li', {}, `${n} ${hint} `, h('button', { type: 'button', class: 'link', 'data-tour': 'byok-remove', onclick: async () => {
        try { await call(`/projects/${id}/byok/${n}`, 'DELETE'); toast('Removed.'); route() } catch (err) { toast(err.message, true) }
      } }, 'Remove')))) : h('p', { class: 'muted' }, 'None: the project runs on Klavoz Cloud\'s keys.'),
      h('div', { class: 'row' },
        field('Provider', 'Requests to this provider\'s models use your key and do not count toward the cost quota.', provider),
        field('API key', 'Stored encrypted (AES-256-GCM). It is never shown again, only its last four characters.', key)),
      h('div', { class: 'actions' }, h('button', { type: 'button', 'data-tour': 'byok-save', onclick: async () => {
        try { await call(`/projects/${id}/byok/${provider.value()}`, 'PUT', { apiKey: key.value }); toast('Key saved.'); route() } catch (err) { toast(err.message, true) }
      } }, 'Save key')))
  }

  return [
    h('h1', {}, p.name, ' ', h('span', { class: 'badge' }, p.plan), p.disabled ? [' ', h('span', { class: 'badge off' }, 'stopped')] : null),
    tabs(p, 'settings'),
    h('div', { class: 'card', 'data-tour-scope': 'settings' },
      h('h2', {}, 'App'),
      field('Project name', 'Only for this console.', name),
      field('App name', 'The name users know the app by; the assistant uses it.', appName),
      field('What the app does', 'Its main parts and how they are reached. It goes to the model with every request: no secrets.', description),
      field('Goals (JSON)', 'Optional hints for paths the map cannot tell: a list of { id, match: [words], hint, doneWhen }.', goals),
      field('Allowed origins', 'Sites whose pages may call this project, such as https://app.example.com. "*" allows any site.', origins),
      h('div', { class: 'row' },
        field('Chat model', 'Answers the questions typed in the chat.', chat),
        field('Tour model', 'Writes each tour step; a fast, cheap model fits.', tour)),
      operator ? [
        h('h2', {}, 'Plan and quota'),
        h('div', { class: 'row' },
          field('Plan', 'Sets the monthly limits; the fields next to it override them.', plan),
          field('Tour steps a month', 'Empty: the plan\'s. 0: no limit.', quota.steps)),
        h('div', { class: 'row' },
          field('Chat answers a month', 'Empty: the plan\'s. 0: no limit.', quota.chats),
          field('Model cost a month (USD)', 'Counts only requests on Klavoz Cloud\'s keys. Empty: the plan\'s. 0: no limit.', quota.usd)),
        h('div', { class: 'field' }, disabled)
      ] : null,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: save, 'data-tour': 'settings-save' }, 'Save'))),
    h('div', { class: 'card' },
      h('h2', {}, 'Keys'),
      field('Public key', 'Goes in the snippet on the site; anyone can see it. The origins and the quota bound what it can spend.', h('code', { class: 'secret' }, p.publicKey)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'secondary', 'data-tour': 'keys-rotate-public', onclick: () => rotate('public') }, 'Rotate public key'),
        h('button', { type: 'button', class: 'secondary', 'data-tour': 'keys-rotate-admin', onclick: () => rotate('admin') }, 'Rotate admin key'),
        operator ? h('button', { type: 'button', class: 'danger', 'data-tour': 'project-delete', onclick: async () => {
          if (!confirm(`Delete ${p.name} with its usage? This cannot be undone.`)) return
          try { await call(`/projects/${id}`, 'DELETE'); toast('Deleted.'); location.hash = '#/projects' } catch (err) { toast(err.message, true) }
        } }, 'Delete project') : null)),
    byokCard()
  ]
}

async function mapPage(id) {
  const [p, map] = await Promise.all([call(`/projects/${id}`), call(`/projects/${id}/map`)])
  const editor = h('textarea', { class: 'code', spellcheck: 'false', 'data-tour': 'map-editor' })
  editor.value = JSON.stringify({ places: map.places }, null, 2)
  const result = h('div', { role: 'status' })
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true })
  file.addEventListener('change', async () => { if (file.files[0]) editor.value = await file.files[0].text() })

  const show = r => result.replaceChildren(
    h('p', {}, r.ok ? `${r.places.length} places, no errors.` : 'The map has errors.'),
    r.errors.length ? h('ul', { class: 'errors' }, r.errors.map(e => h('li', {}, e))) : null,
    r.warnings.length ? h('ul', { class: 'warnings' }, r.warnings.map(w => h('li', {}, w))) : null)
  const parsed = () => { try { return JSON.parse(editor.value) } catch (e) { show({ ok: false, places: [], errors: [`Not JSON: ${e.message}`], warnings: [] }); return undefined } }

  return [
    h('h1', {}, p.name),
    tabs(p, 'map'),
    h('div', { class: 'card' },
      h('p', { class: 'muted' }, 'The app\'s klavoz.map.json: what is on other pages, in tabs and menus. Without the code here, only the map itself is checked; run `npx @klavoz/server check` in the app\'s repository too.'),
      field('Map (JSON)', 'A list of places or { "places": [...] }: tour, label, route, open, does, needs.', editor),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'secondary', 'data-tour': 'map-upload', onclick: () => file.click() }, 'Load a file'),
        h('button', { type: 'button', class: 'secondary', 'data-tour': 'map-check', onclick: async () => {
          const v = parsed(); if (v === undefined) return
          try { show(await call(`/projects/${id}/map/check`, 'POST', v)) } catch (err) { toast(err.message, true) }
        } }, 'Check'),
        h('button', { type: 'button', 'data-tour': 'map-save', onclick: async () => {
          const v = parsed(); if (v === undefined) return
          try { show(await call(`/projects/${id}/map`, 'PUT', v)); toast('Map saved.') } catch (err) { if (err.data && err.data.errors) show(err.data); toast(err.message, true) }
        } }, 'Save map'), file),
      result)
  ]
}

async function usagePage(id) {
  const [p, u] = await Promise.all([call(`/projects/${id}`), call(`/projects/${id}/usage`)])
  const meter = (text, used, limit, fmt) => {
    const share = limit ? Math.min(1, used / limit) : 0
    const fill = h('span', {})
    fill.style.width = `${Math.round(share * 100)}%`
    return h('div', { class: 'meter' },
      h('div', { class: 'meter-head' }, h('span', {}, text), h('span', {}, limit ? `${fmt(used)} of ${fmt(limit)}` : `${fmt(used)} (no limit)`)),
      h('div', { class: `bar${share >= 1 ? ' full' : ''}`, role: 'progressbar', 'aria-label': text, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(share * 100)) }, fill))
  }
  const tours = u.tours.reduce((a, t) => ({ started: a.started + t.started, reached: a.reached + t.goalReached }), { started: 0, reached: 0 })
  return [
    h('h1', {}, p.name),
    tabs(p, 'usage'),
    h('div', { class: 'card' },
      h('h2', {}, `This month (${u.month}, UTC)`),
      meter('Tour steps', u.usage.steps, u.quota.steps, num),
      meter('Chat answers', u.usage.chats, u.quota.chats, num),
      meter('Model cost on Klavoz Cloud keys', u.usage.cloudCost, u.quota.usd, money),
      h('table', {}, h('tbody', {},
        h('tr', {}, h('th', {}, 'Steps shown again without the model'), h('td', {}, num(u.usage.replayedSteps))),
        h('tr', {}, h('th', {}, 'Input tokens'), h('td', {}, num(u.usage.inputTokens))),
        h('tr', {}, h('th', {}, 'Output tokens'), h('td', {}, num(u.usage.outputTokens))),
        h('tr', {}, h('th', {}, 'Model cost, own keys included'), h('td', {}, money(u.usage.cost))),
        h('tr', {}, h('th', {}, 'Tours started since this server started'), h('td', {}, num(tours.started))),
        h('tr', {}, h('th', {}, 'Tours that reached their goal'), h('td', {}, num(tours.reached)))))),
    h('p', { class: 'muted' }, 'When a limit is reached, tour steps and chat answers are refused (HTTP 402) until the next month.')
  ]
}

async function installPage(id) {
  const [p, s] = await Promise.all([call(`/projects/${id}`), call(`/projects/${id}/snippet`)])
  const copy = text => async () => {
    try { await navigator.clipboard.writeText(text); toast('Copied.') } catch { toast('Copy did not work; select the text instead.', true) }
  }
  return [
    h('h1', {}, p.name),
    tabs(p, 'install'),
    p.allowedOrigins.length ? null : h('div', { class: 'notice', role: 'alert' }, 'Add the site\'s origin in Settings first: until then, browsers are refused.'),
    h('div', { class: 'card' },
      h('h2', {}, 'Script tag'),
      h('p', {}, 'Put it before </body> on every page of the app. It loads the guide and its chat button.'),
      h('pre', { class: 'snippet' }, s.html),
      h('div', { class: 'actions' }, h('button', { type: 'button', 'data-tour': 'install-copy', onclick: copy(s.html) }, 'Copy'))),
    h('div', { class: 'card' },
      h('h2', {}, 'npm'),
      h('pre', { class: 'snippet' }, `npm install klavoz\n\n${s.npm}`),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'secondary', 'data-tour': 'install-copy-npm', onclick: copy(s.npm) }, 'Copy'))),
    h('div', { class: 'card' },
      h('h2', {}, 'Then'),
      h('p', {}, 'Tag the app\'s controls with data-tour and upload its klavoz.map.json in the Map tab: tours find their way much better with both.'))
  ]
}

// ---------- router ----------

async function route() {
  const hash = location.hash || '#/projects'
  const token = sessionStorage.getItem(TOKEN)
  if (!token && hash !== '#/login') { location.hash = '#/login'; return }
  if (token && !me) {
    try { me = await call('/me') } catch { return }
  }
  document.getElementById('sign-out').hidden = !me
  document.getElementById('nav-new').hidden = !me || me.role !== 'operator'
  document.getElementById('who').textContent = me ? (me.role === 'operator' ? 'Operator' : 'Project owner') : ''

  const m = /^#\/p\/([a-z0-9]+)\/(settings|map|usage|install)$/i.exec(hash)
  try {
    const page = hash === '#/login' ? loginPage()
      : hash === '#/new' ? (me.role === 'operator' ? newProjectPage() : [h('p', {}, 'Only the operator creates projects.')])
      : m ? await ({ settings: settingsPage, map: mapPage, usage: usagePage, install: installPage })[m[2]](m[1])
      : await projectsPage()
    main.replaceChildren(...page)
    main.focus()
  } catch (err) {
    if (err.message !== 'Signed out.') main.replaceChildren(h('div', { class: 'card', role: 'alert' }, err.message))
  }
}

document.getElementById('sign-out').addEventListener('click', signOut)
window.addEventListener('hashchange', route)
route()
