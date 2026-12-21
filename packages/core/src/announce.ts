/** What's new: a card shown once per id, with a Show me for each new thing that has a goal. */
import { CARD_CSS } from './assist.js'
import { createLayer, h, icon } from './ui.js'
import type { Announcement, KlavozTheme, Labels } from './types.js'

const SEEN = 'klavoz.announced'

const seenIds = (): string[] => {
  try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[] } catch { return [] }
}

export function showAnnouncement(a: Announcement, deps: { labels: Labels; theme?: KlavozTheme; startTour(goal: string, hint?: string): void }): () => void {
  const items = (a?.items ?? []).filter(i => i?.text?.trim())
  if (!a?.id || !items.length || seenIds().includes(a.id)) return () => undefined
  const L = deps.labels
  const markSeen = () => {
    try { localStorage.setItem(SEEN, JSON.stringify([...seenIds(), a.id].slice(-50))) } catch { /* blocked */ }
  }
  const layer = createLayer('announce', CARD_CSS, deps.theme)
  layer.host.style.bottom = '88px'
  layer.host.style.right = '20px'
  // Seen once the user closed it or asked for a tour; taken away with the instance, it comes again next time.
  const close = () => { markSeen(); layer.remove() }
  layer.root.append(h('div', { class: 'card', role: 'dialog', 'aria-label': a.title ?? L.announceTitle },
    h('header', { class: 'head' }, icon('bell', 16), h('span', { class: 'title' }, a.title ?? L.announceTitle),
      h('button', { type: 'button', class: 'icon', title: L.dismiss, 'aria-label': L.dismiss, onclick: close }, icon('close', 16))),
    h('ul', { class: 'items' }, ...items.slice(0, 5).map(item => h('li', { class: 'item' },
      h('p', { class: 'text' }, item.text),
      item.goal ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); deps.startTour(item.goal!, item.hint) } }, L.showMe) : null)))))
  return () => layer.remove()
}
