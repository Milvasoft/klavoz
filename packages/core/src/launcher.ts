/**
 * A minimal floating chat without a framework, for the <script> tag build and the extension: a round button that opens
 * a small panel talking to /v1/chat. A show_me answer starts a tour (through the instance) and folds the panel away so
 * the screen is visible. The React package has the full chat; this one is plain text.
 */
import type { ChatMessage } from '@klavoz/protocol'
import { format } from './labels.js'
import { createLayer, h, icon } from './ui.js'
import type { ChatClient, KlavozTheme, Labels } from './types.js'

interface Entry { role: 'user' | 'assistant' | 'tour'; content: string; error?: boolean }

export interface LauncherDeps {
  chat: ChatClient
  labels: Labels
  theme?: KlavozTheme
  startTour(goal: string): void
  tourActive(): boolean
}

const STORE = 'klavoz.launcher'

export function mountLauncher(deps: LauncherDeps, options: { position?: 'bottom-right' | 'bottom-left'; title?: string } = {}): () => void {
  const L = deps.labels
  const side = options.position === 'bottom-left' ? 'left' : 'right'
  const layer = createLayer('launcher', LAUNCHER_CSS, deps.theme)
  layer.host.style.bottom = '20px'
  layer.host.style[side] = '20px'

  let entries: Entry[] = []
  try { entries = JSON.parse(sessionStorage.getItem(STORE) ?? '[]') as Entry[] } catch { /* none */ }
  let open = false
  let streaming: { abort(): void } | null = null

  const list = h('div', { class: 'list', role: 'log', 'aria-live': 'polite' })
  const input = h('textarea', { class: 'input', rows: '1', placeholder: L.placeholder, 'aria-label': L.placeholder })
  const showMe = h('button', { type: 'button', class: 'icon', title: L.showMe, 'aria-label': L.showMe }, icon('tour', 18))
  const send = h('button', { type: 'button', class: 'send', title: L.send, 'aria-label': L.send }, icon('send', 18))
  const panel = h('div', { class: `panel ${side}`, role: 'dialog', 'aria-label': options.title ?? L.chatTitle, hidden: true },
    h('header', { class: 'head' },
      h('span', { class: 'title' }, options.title ?? L.chatTitle),
      h('button', { type: 'button', class: 'icon', title: L.minimize, 'aria-label': L.minimize, onclick: () => toggle(false) }, icon('minus', 16))),
    list,
    h('form', { class: 'composer', onsubmit: (e: Event) => { e.preventDefault(); submit() } }, input, showMe, send))
  const fab = h('button', { type: 'button', class: 'fab', title: L.openChat, 'aria-label': L.openChat, onclick: () => toggle() }, icon('chat', 22))
  layer.root.append(panel, fab)

  const save = () => { try { sessionStorage.setItem(STORE, JSON.stringify(entries.slice(-40))) } catch { /* full or blocked */ } }

  const draw = () => {
    list.replaceChildren(...(entries.length ? [] : [h('p', { class: 'intro' }, L.chatIntro)]), ...entries.map(e => e.role === 'tour'
      ? h('div', { class: 'chip' }, icon('tour', 14), format(L.showingYou, { goal: e.content }))
      : h('div', { class: `msg ${e.role}${e.error ? ' error' : ''}` }, e.content || '…')))
    list.scrollTop = list.scrollHeight
    send.replaceChildren(icon(streaming ? 'stop' : 'send', 18))
    send.title = streaming ? L.stop : L.send
    send.setAttribute('aria-label', send.title)
  }

  const toggle = (value = !open) => {
    open = value
    panel.hidden = !open
    fab.hidden = open
    if (open) { draw(); input.focus() }
  }

  const tour = (goal: string) => {
    entries.push({ role: 'tour', content: goal })
    save()
    draw()
    toggle(false)
  }

  const submit = () => {
    if (streaming) { streaming.abort(); streaming = null; draw(); return }
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    entries.push({ role: 'user', content: text })
    const answer: Entry = { role: 'assistant', content: '' }
    entries.push(answer)
    draw()
    const messages: ChatMessage[] = entries
      .filter(e => (e.role === 'user' || e.role === 'assistant') && e.content && !e.error)
      .map(e => ({ role: e.role as ChatMessage['role'], content: e.content }))
    const call = deps.chat.send({ messages, allowTours: true }, {
      onDelta: (t) => { answer.content += t; draw() },
      onTool: (input) => tour(input.goal),
      onDone: () => { streaming = null; if (!answer.content) entries.splice(entries.indexOf(answer), 1); save(); draw() },
      onError: (message) => { streaming = null; answer.content = message; answer.error = true; save(); draw() }
    })
    streaming = call
    draw()
  }

  showMe.addEventListener('click', () => {
    const text = input.value.trim()
    if (!text) return
    input.value = ''
    tour(text)
    deps.startTour(text)
  })
  input.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
  })

  return () => {
    streaming?.abort()
    layer.remove()
  }
}

const LAUNCHER_CSS = `
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.fab {
  display: grid; place-items: center; width: 56px; height: 56px; border: 0; border-radius: 50%;
  background: var(--klz-accent); color: #fff; cursor: pointer; box-shadow: 0 10px 28px rgba(15, 18, 34, .28);
}
.fab:hover { filter: brightness(1.08); }
.panel {
  position: absolute; bottom: 0; width: 360px; height: 520px; max-height: calc(100vh - 40px);
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid rgba(15, 18, 34, .08); border-radius: var(--klz-radius); background: #fff; color: #1b1d2a;
  font: 14px/1.45 var(--klz-font); box-shadow: 0 18px 48px rgba(15, 18, 34, .25);
}
.panel.right { right: 0; } .panel.left { left: 0; }
.head { display: flex; align-items: center; gap: 8px; padding: 12px 14px; background: var(--klz-accent); color: #fff; font-weight: 600; }
.head .icon { color: #fff; }
.title { flex: 1; }
.list { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.intro { margin: auto 16px; text-align: center; color: #6b6f85; }
.msg { max-width: 85%; padding: 8px 12px; border-radius: 14px; white-space: pre-wrap; word-wrap: break-word; }
.msg.user { align-self: flex-end; background: var(--klz-accent); color: #fff; border-bottom-right-radius: 4px; }
.msg.assistant { align-self: flex-start; background: #f2f3f8; border-bottom-left-radius: 4px; }
.msg.error { background: #fdecea; color: #a5281b; }
.chip {
  align-self: center; display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
  background: color-mix(in srgb, var(--klz-accent) 12%, #fff); color: var(--klz-accent); font-size: 12px; font-weight: 500;
}
.composer { display: flex; align-items: flex-end; gap: 6px; padding: 10px; border-top: 1px solid rgba(15, 18, 34, .08); }
.input {
  flex: 1; resize: none; max-height: 120px; padding: 8px 10px; border: 1px solid rgba(15, 18, 34, .14);
  border-radius: 10px; font: inherit; color: inherit; background: #fff; outline: none;
}
.input:focus { border-color: var(--klz-accent); }
.icon, .send {
  display: grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: 10px;
  background: transparent; color: #6b6f85; cursor: pointer;
}
.icon:hover { background: rgba(15, 18, 34, .06); }
.send { background: var(--klz-accent); color: #fff; }
button:focus-visible { outline: 2px solid var(--klz-accent); outline-offset: 2px; }
@media (max-width: 480px) {
  .panel { position: fixed; inset: 0; width: auto; height: auto; max-height: none; border-radius: 0; }
}
`
