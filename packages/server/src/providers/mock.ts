import { matchGoals } from '@klavoz/protocol'
import type { AppKnowledge, ScreenElement, TourNextRequest } from '@klavoz/protocol'
import type { Completion, CompleteRequest, KlavozProvider, StreamChunk, StreamRequest } from './types.js'

/**
 * A deterministic model without network, so the demo and the tests run without a key. Tour steps are picked from the
 * structured request by simple word matching; the chat answers how-to questions with show_me.
 */
export function mockProvider(): KlavozProvider {
  return {
    name: 'mock',

    async complete(request: CompleteRequest): Promise<Completion> {
      const text = request.tour
        ? JSON.stringify(mockStep(request.tour, request.knowledge))
        : 'This is the mock model. Configure a provider for real answers.'
      return { text, inputTokens: tokens(request.system) + tokens(request.prompt), outputTokens: tokens(text), model: 'mock' }
    },

    async *stream(request: StreamRequest): AsyncGenerator<StreamChunk> {
      const last = [...request.messages].reverse().find(m => m.role === 'user')?.content ?? ''
      const turkish = looksTurkish(last)
      const howTo = /\b(how|where|show)\b|nas[ıi]l|nerede|g[öo]ster/i.test(last)
      const canTour = !!request.tools?.some(t => t.name === 'show_me')
      let out = ''
      const say = function* (sentence: string): Generator<StreamChunk> {
        const words = sentence.split(/(?<= )/)
        for (const word of words) {
          out += word
          yield { type: 'delta', text: word }
        }
      }
      if (howTo && canTour) {
        yield* say(turkish ? 'Ekranında adım adım göstereyim.' : 'Let me show you on your screen.')
        yield { type: 'tool', name: 'show_me', input: { goal: last.trim().slice(0, 300) } }
      } else {
        const echo = last.trim().slice(0, 200)
        yield* say(turkish
          ? `Mock model: "${echo}" dedin. Gerçek cevaplar için bir sağlayıcı ayarla.`
          : `Mock model: you said "${echo}". Configure a provider for real answers.`)
      }
      yield { type: 'usage', inputTokens: tokens(request.system) + request.messages.reduce((n, m) => n + tokens(m.content), 0), outputTokens: tokens(out) }
    }
  }
}

interface MockStep {
  target: string | null
  text: string
  waitFor: 'click' | 'input' | 'route' | 'none'
  done: boolean
}

const CLOSE = /\b(cancel|close|dismiss|iptal|kapat|vazge[çc])\b|^\s*[x×✕]\s*$/i
const SAVE = /\b(save|submit|publish|kaydet|g[öo]nder|yay[ıi]nla)\b/i

/** Picks the next step from the screen the way a careful but simple model would. */
export function mockStep(request: TourNextRequest, knowledge?: AppKnowledge | null): MockStep {
  const screen = request.screen
  const elements = (screen.elements ?? []).filter(e => e?.id)
  const turkish = (request.locale ?? '').toLowerCase().startsWith('tr') || looksTurkish(request.goal)
  const click = (e: ScreenElement): MockStep => ({
    target: e.id,
    text: turkish ? `${clean(e.label)} öğesine tıkla.` : `Click ${clean(e.label)}.`,
    waitFor: e.role.startsWith('link') ? 'route' : 'click',
    done: false
  })
  const state = screen.state ?? ''

  // A blocking dialog comes first: answer it, keeping the user's work.
  if (/blocking/i.test(state)) {
    const buttons = elements.filter(e => isButton(e) && !CLOSE.test(e.label))
    const pick = buttons[0] ?? elements.find(e => isButton(e)) ?? elements[0]
    if (pick) return click(pick)
  }

  const unmet = (screen.unmet ?? []).filter(u => u?.trim())
  if (unmet.length) {
    const empty = elements.find(e => /^(input|textarea)/i.test(e.role) && /\(empty\b/i.test(e.label))
    if (empty) {
      const label = clean(empty.label)
      return { target: empty.id, text: turkish ? `${label} alanını doldur.` : `Fill in ${label}.`, waitFor: 'input', done: false }
    }
  }

  const hints = matchGoals(request.goal, knowledge?.goals)
  const markers = hints.flatMap(h => doneMarkers(h.doneWhen))
  const lowState = state.toLowerCase()
  if (markers.some(m => lowState.includes(m)) || /\b(saved|created|kaydedildi|oluşturuldu)\b/i.test(state)) {
    return { target: null, text: turkish ? 'Tamam, hedefe ulaştın.' : 'Done, you reached your goal.', waitFor: 'none', done: true }
  }

  const words = new Set(stems(`${request.goal} ${hints.map(h => h.hint).join(' ')}`))
  const used = request.steps.filter(s => s.outcome === 'done')
  const wasUsed = (e: ScreenElement) => used.some(s =>
    // Ids are only valid for one read, so a used element is known by its tour name or label.
    (s.target && (s.target === e.tour || s.target === e.label)) ||
    (clean(e.label).length >= 3 && s.text.includes(clean(e.label))))

  const route = stems(screen.route ?? '').join(' ')
  // A hint is a path ("Deals in the sidebar, then New deal..."): its earliest part that the screen can do comes first.
  for (const segment of hints.flatMap(h => h.hint.split(/[,;.]|\bthen\b|\bsonra\b/i))) {
    const part = new Set(stems(segment))
    if (!part.size) continue
    let pick: ScreenElement | null = null
    let pickScore = 0
    for (const e of elements) {
      if (wasUsed(e) || isHere(e) || /\((filled|checked)\)/i.test(e.label)) continue
      if (unmet.length && SAVE.test(e.label)) continue
      const overlap = stems(`${e.label} ${e.tour ?? ''}`).filter(w => part.has(w)).length
      if (overlap > pickScore) { pick = e; pickScore = overlap }
    }
    if (pick) return click(pick)
  }

  // A navigation link to the page the user is already on is not a step.
  function isHere(e: ScreenElement): boolean {
    if (!e.role.startsWith('link')) return false
    const label = stems(clean(e.label))
    return label.length > 0 && label.every(w => route.includes(w))
  }

  let best: ScreenElement | null = null
  let bestScore = 0
  for (const e of elements) {
    if (wasUsed(e)) continue
    if (unmet.length && SAVE.test(e.label)) continue
    const overlap = stems(`${e.label} ${e.tour ?? ''}`).filter(w => words.has(w)).length
    if (!overlap) continue
    const score = overlap + (isButton(e) || e.role.startsWith('link') ? 0.5 : 0)
    if (score > bestScore) { best = e; bestScore = score }
  }
  if (best) return click(best)

  return {
    target: null,
    text: turkish ? 'Bu ekranda hedefine götüren bir şey göremiyorum; menüden ilgili sayfayı aç.' : 'Nothing on this screen leads there; open the right page from the menu.',
    waitFor: 'none',
    done: false
  }
}

const isButton = (e: ScreenElement) => /^(button|menuitem|tab|link)/i.test(e.role)

const clean = (label: string) => label.replace(/\((empty|filled)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim()

export function looksTurkish(text: string): boolean {
  return /[çğıöşüÇĞİÖŞÜ]/.test(text) || /nas[ıi]l/i.test(text)
}

/** Lowercase words of 3+ letters, stemmed to their first 4 letters (good enough for English and Turkish suffixes). */
export function stems(text: string): string[] {
  return text
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter(w => w.length >= 3)
    .map(w => w.slice(0, 4))
}

/** "the state says contact-saved" → ["contact-saved"]; plain sentences give their last word. */
function doneMarkers(doneWhen?: string): string[] {
  if (!doneWhen?.trim()) return []
  const tokens = doneWhen.toLowerCase().split(/[\s,;:"'`]+/).filter(Boolean)
  const marked = tokens.filter(t => /[-_]/.test(t))
  if (marked.length) return marked
  const last = tokens[tokens.length - 1]?.replace(/[.!]$/, '')
  return last && last.length >= 4 ? [last] : []
}

const tokens = (text: string) => Math.ceil((text ?? '').length / 4)
