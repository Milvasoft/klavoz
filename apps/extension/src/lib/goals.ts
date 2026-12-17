import type { GoalHint } from '@klavoz/protocol'
import type { GoalRecording, RecordedStep, TagRecord } from '../shared/types.js'
import { slugify } from './slug.js'

/** Words that say nothing about which goal is meant (English and Turkish). */
const STOPWORDS = new Set([
  // English
  'a', 'an', 'the', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'it', 'its', 'is', 'are', 'be', 'to', 'of', 'in', 'on',
  'at', 'for', 'and', 'or', 'with', 'from', 'by', 'this', 'that', 'how', 'do', 'does', 'can', 'could', 'would', 'should',
  'where', 'what', 'which', 'who', 'when', 'why', 'there', 'here', 'want', 'need', 'please', 'show', 'tell', 'help',
  'way', 'some', 'any', 'one', 'new', 'create', 'add', 'make', 'get', 'set', 'up', 'use', 'find', 'go', 'into', 'about',
  'have', 'has', 'will', 'just', 'like', 'let', 'lets',
  // Turkish
  'bir', 've', 'ile', 'için', 'icin', 'bu', 'şu', 'su', 'o', 'ben', 'benim', 'sen', 'biz', 'mi', 'mı', 'mu', 'mü', 'ne',
  'nasıl', 'nasil', 'nerede', 'nereden', 'nereye', 'hangi', 'neden', 'niye', 'da', 'de', 'ki', 'ya', 'veya', 'yeni',
  'istiyorum', 'isterim', 'lazım', 'lazim', 'gerek', 'yapabilirim', 'yaparım', 'yaparim', 'yapılır', 'yapilir', 'yap',
  'ekle', 'eklerim', 'ekleyebilirim', 'oluştur', 'olustur', 'oluştururum', 'olustururum', 'göster', 'goster', 'bana',
  'lütfen', 'lutfen', 'nasıl', 'acaba', 'var', 'yok'
])

/** Words of the sample question that select this goal: lowercase, no stopwords or short words, at most 6. */
export function matchWords(question: string, max = 6): string[] {
  const lower = question.replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase()
  const words = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const out: string[] = []
  for (const w of words) {
    if (w.length < 3 || STOPWORDS.has(w) || /^\d+$/.test(w) || out.includes(w)) continue
    out.push(w)
    if (out.length >= max) break
  }
  return out
}

/** "Contacts → New contact → Name → Save": the labels of the steps, repeats in a row collapsed. */
export function hintFromSteps(steps: Pick<RecordedStep, 'label'>[]): string {
  const labels: string[] = []
  for (const s of steps) {
    const label = s.label.trim()
    if (!label) continue
    if (labels[labels.length - 1] === label) continue
    labels.push(label)
  }
  return labels.join(' → ')
}

/** A goal id suggestion from the sample question: "How do I add a contact?" → contact. */
export function suggestGoalId(question: string): string {
  return slugify(matchWords(question, 4).join(' ')) || slugify(question) || 'goal'
}

/** The GoalHint the server's knowledge.goals expects. */
export function buildGoalHint(rec: Pick<GoalRecording, 'id' | 'question' | 'steps' | 'doneWhen' | 'hint'>): GoalHint {
  const hint = rec.hint?.trim() || hintFromSteps(rec.steps)
  let match = matchWords(rec.question)
  if (match.length === 0) match = rec.id.split('-').filter(w => w.length >= 3)
  const goal: GoalHint = { id: rec.id, match, hint }
  const done = rec.doneWhen?.trim()
  if (done) goal.doneWhen = done
  return goal
}

/** The klavoz.config.json part for the goals: { "knowledge": { "goals": [...] } }. */
export function configSnippet(goals: GoalRecording[]): string {
  return JSON.stringify({ knowledge: { goals: goals.map(buildGoalHint) } }, null, 2)
}

const VOID = new Set(['input', 'img', 'br', 'hr', 'area', 'col', 'embed', 'source', 'track', 'wbr'])

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function escapeComment(s: string): string {
  return s.replace(/--/g, '- -')
}

/** For developers: which element gets which data-tour, with the selector it has today. */
export function tagsSnippet(tags: TagRecord[]): string {
  if (tags.length === 0) return ''
  return tags.map(t => {
    const tag = /^[a-z][a-z0-9-]*$/.test(t.tagName) ? t.tagName : 'div'
    const open = `<${tag} data-tour="${escapeHtml(t.name)}"`
    const el = VOID.has(tag) ? `${open} />` : `${open}>${escapeHtml(t.label)}</${tag}>`
    return `${el}  <!-- now: ${escapeComment(t.selector)} -->`
  }).join('\n')
}

/** Everything recorded for a site, as one JSON file. */
export function exportJson(origin: string, tags: TagRecord[], goals: GoalRecording[]): string {
  return JSON.stringify({
    origin,
    exportedAt: new Date().toISOString(),
    knowledge: { goals: goals.map(buildGoalHint) },
    tags: tags.map(({ name, selector, label, role, tagName }) => ({ name, selector, label, role, tagName })),
    recordings: goals
  }, null, 2)
}
