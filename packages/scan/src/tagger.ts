/**
 * Finds, for every suggested data-tour, the one tag in the source code that makes the control, and adds the attribute
 * there. It writes nothing but that attribute (and, for a menu made from a list, one field per item). Where the code does
 * not give a single answer it changes nothing and says why.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { attribute, blankComments, closeOf, literals, readTags, type SourceTag } from './markup.js'
import { pageFiles } from './pages.js'
import type { DraftPlace, SeenControl } from './places.js'
import { routePattern } from './routes.js'
import { fold, keyMatch, spacesOf, type TextKey, type Translations } from './translations.js'

const CODE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.vue', '.svelte', '.astro', '.html', '.cshtml', '.razor', '.php', '.erb', '.ejs', '.hbs', '.twig', '.liquid'])
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'bin', 'obj', 'coverage', 'vendor', 'test', 'tests', '__tests__', '__mocks__'])
const NOT_APP = /\.(test|spec|stories|min|d)\.\w+$/

export interface SourceFile {
  /** Relative to the source folder, with "/". */
  path: string
  text: string
}

/** The app's own source files. Files that are not valid UTF-8 are left out: writing them back would change them. */
export function readSource(root: string): SourceFile[] {
  const files: SourceFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(path); continue }
      if (!CODE.has(extname(entry.name)) || NOT_APP.test(entry.name)) continue
      const bytes = readFileSync(path)
      const text = bytes.toString('utf8')
      if (Buffer.from(text, 'utf8').equals(bytes)) files.push({ path: relative(root, path).replace(/\\/g, '/'), text })
    }
  }
  walk(root)
  return files
}

export interface Insertion { path: string; at: number; text: string }

/** A place in the code that may be the control. */
export interface Candidate {
  path: string
  line: number
  score: number
  /** The code around it, for a person or a model to choose by. */
  snippet: string
  insertions: Insertion[]
  /** The tag the attribute goes on. */
  element: string
  /** The attribute goes on a component, which must hand it on to a real element. */
  component: boolean
  /** Identifies the tag: two controls made by the same tag cannot both be named there. */
  key: string
}

export type Decision = { tour: string; label: string; route?: string } & (
  | { status: 'found'; candidate: Candidate }
  | { status: 'unclear'; candidates: Candidate[]; reason: string }
  | { status: 'missing'; reason: string }
)

const CLICKABLE = new Set(['a', 'button', 'summary', 'input'])
const CLICK_NAME = /(button|btn|link|tab|menu-?item|item|trigger|toggle|switch|checkbox|radio|action|anchor|nav)/i
const NOT_CLICK_NAME = /(text|label|icon|title|list|group|content|panel|badge|image|provider|separator|header|footer|menu|toolbar|actions|buttons|items|links|tabs|search)$/i
const CLICK_ATTR = /^(onClick|onPress|onSelect|onAction|onMouseDown|onPointerDown|onclick|on:click|@click(\..*)?|v-on:click|\(click\)|\(press\)|href|to|:href|:to|\[href\]|routerLink|\[routerLink\]|asp-(page|action|controller))$/
const HREF_ATTR = ['href', 'to', 'routerLink', 'path', 'url', 'asp-page']
/** Attributes whose text never names the control on the screen. */
const NOT_TEXT = /^(class|className|id|key|ref|type|style|href|to|src|name|value|variant|size|color|role|target|rel|data-.*|v-.*|on.*|@.*|\(.*|#.*|d|viewBox|fill|stroke|width|height|icon|path)$/

const isComponent = (tag: SourceTag) => /^[A-Z]/.test(tag.name) || /[.-]/.test(tag.name)

function clickable(tag: SourceTag): boolean {
  if (CLICKABLE.has(tag.name)) return true
  const role = attribute(tag, 'role', ':role')
  if (role) return role.code || /^(button|link|tab|menuitem|switch|checkbox|radio)/.test(role.value ?? '')
  // A <div> with a click handler and no role is none of the controls the scanner reads.
  if (!isComponent(tag)) return false
  if (tag.attrs.some(a => CLICK_ATTR.test(a.name))) return true
  return CLICK_NAME.test(tag.name) && !NOT_CLICK_NAME.test(tag.name)
}

/** A piece of a control's text: what it can say, and whether it also shows something only known at run time. */
interface Piece { options: string[]; keys: string[]; dynamic: boolean }

function pieceOf(code: string): Piece {
  // Attributes of an element inside the code (intent="edit") say nothing.
  const found = literals(code.replace(/([\w-])=(?:"[^"\n]*"|'[^'\n]*')/g, '$1'))
  // {'Orders'} says Orders; {t('orders')} says what the key says; {name} is only known at run time.
  const plain = /^\s*(["'`]).*\1\s*$/s.test(code) || /\?|&&|\|\|/.test(code)
  return { options: plain ? found : [], keys: found, dynamic: !found.length || !/^\s*["'`]/.test(code) }
}

/** The text between a tag and its closing tag, cut where another element starts or ends. */
function piecesOf(content: string): Piece[][] {
  const runs: Piece[][] = [[]]
  let plain = ''
  const flush = () => {
    const text = decode(plain).replace(/\s+/g, ' ').trim()
    if (text) runs[runs.length - 1].push({ options: [text], keys: [], dynamic: false })
    plain = ''
  }
  for (let i = 0; i < content.length;) {
    const c = content[i]
    if (c === '<' && /[A-Za-z/>]/.test(content[i + 1] ?? '')) {
      flush()
      if (runs[runs.length - 1].length) runs.push([])
      const tag = /^<\/?[A-Za-z][\w.:-]*/.test(content.slice(i, i + 80)) ? endOfTag(content, i) : content.indexOf('>', i) + 1
      i = tag > i ? tag : i + 1
    } else if (c === '{') {
      const end = closeOf(content, i)
      if (end < 0) { i++; continue }
      flush()
      const code = content.slice(i, end).replace(/^\{+/, '').replace(/\}+$/, '')
      // Svelte and Angular blocks ({#if}, {/if}, {:else}) say nothing themselves.
      if (code.trim() && !/^\s*[#/:@]/.test(code)) runs[runs.length - 1].push(pieceOf(code))
      i = end
    } else { plain += c; i++ }
  }
  flush()
  return runs.filter(r => r.length)
}

function endOfTag(text: string, at: number): number {
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '"' || c === "'") { const end = text.indexOf(c, i + 1); if (end < 0) return -1; i = end }
    else if (c === '{') { const end = closeOf(text, i); if (end < 0) return -1; i = end - 1 }
    else if (c === '>') return i + 1
  }
  return -1
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }
const decode = (s: string) => s.replace(/&(#?\w+);/g, (all, name: string) => ENTITIES[name] ?? all)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The label as the crawl read it can join a name and a text with " · "; each part counts. */
const partsOf = (label: string) => [...new Set([label, ...label.split(' · ')].map(fold))].filter(Boolean)

const MAX_PIECES = 8
/** A control's own content is short; what is longer is a card or a whole page with a click handler. */
const MAX_CONTENT = 4000

/** A text of a control, ready to be compared with every label. */
interface Says { keys: string[]; strict: RegExp | null; loose: RegExp | null }

function compile(run: Piece[]): Says | null {
  // More pieces than any control has: a container.
  if (!run.length || run.length > MAX_PIECES) return null
  const text = (p: Piece) => `(?:${p.options.map(o => escape(fold(o))).join('|')})`
  const keys = run.length === 1 ? run[0].keys : []
  if (run.every(p => p.options.length)) return { keys, strict: new RegExp(`^${run.map(text).join(' ?')}$`), loose: null }
  const fixed = run.filter(p => !p.dynamic).flatMap(p => p.options).join('').replace(/[^\p{L}]/gu, '')
  if (fixed.length < 3) return keys.length ? { keys, strict: null, loose: null } : null
  // The fixed parts in order with anything between them; run-time parts next to each other count as one.
  let pattern = ''
  for (const p of run) {
    if (!p.dynamic) pattern += `${pattern && !pattern.endsWith('.*') ? ' ?' : ''}${text(p)}`
    else if (!pattern.endsWith('.*')) pattern += '.*'
  }
  return { keys, strict: null, loose: new RegExp(`^${pattern}$`) }
}

/**
 * How surely a text says the label: 10 word for word, 9 through a translation key, 7 through the end of a key, 4 when a
 * part of it is only known at run time ("Inbox {count}"), 0 not.
 */
function textScore(says: Says, label: Label, spaces: string[]): number {
  let best = 0
  for (const { text, keys } of label) {
    if (says.strict?.test(text)) return 10
    if (keys) for (const k of says.keys) best = Math.max(best, [0, 7, 9][keyMatch(k, keys, spaces)])
    if (best < 4 && says.loose?.test(text)) best = 4
  }
  return best
}

type Label = { text: string; keys: TextKey[] | undefined }[]
const labelOf = (label: string, translations: Translations): Label => partsOf(label).map(text => ({ text, keys: translations.get(text) }))

interface ReadFile { path: string; file: SourceFile; text: string; tags: SourceTag[]; clicks: SourceTag[]; forms: SourceTag[]; dialogs: SourceTag[]; spaces: string[]; says: Map<SourceTag, { says: Says; less: number }[]> }

/** A window over the page. <Dialog> around its own trigger (as in Radix) is not one; its content is. */
const isDialog = (tag: SourceTag, tags: SourceTag[]) => /(Modal|Dialog|Drawer|Sheet|(Modal|Dialog|Drawer|Sheet|Popover)\.?Content)$/.test(tag.name) &&
  !tags.some(t => /Trigger$/.test(t.name) && t.start > tag.start && t.start < tag.contentEnd)

/** Everything a tag can say, read once: its content as a whole, each piece of it, and its text attributes. */
function saysOf(read: ReadFile, tag: SourceTag): { says: Says; less: number }[] {
  const had = read.says.get(tag)
  if (had) return had
  const out: { says: Says; less: number }[] = []
  const add = (run: Piece[], less = 0) => { const says = compile(run); if (says) out.push({ says, less }) }
  // A row or card around other links and buttons: the texts in it are theirs.
  const around = read.clicks.some(t => t.start >= tag.contentStart && t.start < tag.contentEnd && t.contentEnd > t.contentStart)
  if (!around && tag.contentEnd - tag.contentStart <= MAX_CONTENT) {
    const runs = piecesOf(read.text.slice(tag.contentStart, tag.contentEnd))
    for (const r of runs) add(r, runs.length > 1 ? 1 : 0)
    if (runs.length > 1) add(runs.flat())
  }
  for (const a of tag.attrs) {
    if (a.value === null || (NOT_TEXT.test(a.name) && !(a.name === 'value' && tag.name === 'input'))) continue
    // A list of options or a function: its texts are not this control's name.
    if (a.code && /^\s*[[{]|=>|\bfunction\b/.test(a.value)) continue
    add([a.code ? pieceOf(a.value) : { options: [decode(a.value)], keys: [], dynamic: false }])
  }
  read.says.set(tag, out)
  return out
}

const lineOf = (text: string, at: number) => text.slice(0, at).split('\n').length

function snippetOf(text: string, at: number, before = 4, after = 5): string {
  const lines = text.split('\n')
  const line = lineOf(text, at) - 1
  return lines.slice(Math.max(0, line - before), line + after + 1).map(l => l.replace(/\r$/, '').slice(0, 200)).join('\n')
}

/** The name of the component or function a position is in: the last one declared before it. */
function ownerOf(text: string, at: number): string {
  let name = ''
  for (const m of text.slice(0, at).matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+([A-Z]\w*)|const\s+([A-Z]\w*)\s*[=:]|class\s+([A-Z]\w*))/gm)) name = m[1] ?? m[2] ?? m[3]
  return name
}

const literalHref = (tag: SourceTag): string | null => {
  const a = tag.attrs.find(x => HREF_ATTR.includes(x.name.replace(/^[:[]|\]$/g, '')))
  if (!a?.value) return null
  if (!a.code) return a.value
  const own = /^\s*["'`]([^"'`$]*)["'`]\s*$/.exec(a.value)
  return own ? own[1] : null
}

const samePage = (href: string, to: string) => {
  const clean = (s: string) => routePattern(s.replace(/[?#](?!\/).*$/, '').replace(/^~/, '').replace(/(.)\/+$/, '$1'))
  return clean(href) === clean(to) || clean(`/${href}`) === clean(to)
}

/** -1 when the tag cannot be the control the browser showed, otherwise a small bonus for what speaks for it. */
function fit(tag: SourceTag, control: SeenControl, { forms, dialogs }: Pick<ReadFile, 'forms' | 'dialogs'>): number {
  // The map holds no save buttons, so a submit button with the same text is another control.
  if (attribute(tag, 'type')?.value === 'submit') return -1
  if (control.inForm === false && forms.some(f => tag.start > f.start && tag.start < f.contentEnd)) return -1
  // Seen before anything was opened: not the button of the same name in a dialog, its footer={…} included.
  if (control.atOnce && dialogs.some(d => tag.start > d.start && tag.start < Math.max(d.openEnd, d.contentEnd))) return -1
  const role = attribute(tag, 'role')
  const own = role && !role.code ? role.value : tag.name === 'a' ? 'link' : tag.name === 'button' || tag.name === 'summary' ? 'button' : null
  if (own && !tag.spread && own !== control.role && !(role?.code)) return -1
  const href = literalHref(tag)
  if (href && control.to) return samePage(href, control.to) ? 6 : -1
  return own === control.role ? 1 : 0
}

/** The control a run-time list makes: { to: '/orders', label: 'Orders' } shown by <Link>{item.label}</Link>. */
function fromList(read: ReadFile, label: Label, name: string, control: SeenControl): { candidates: Omit<Candidate, 'score'>[]; note?: string } {
  const { file, text, clicks } = read
  const found: Omit<Candidate, 'score'>[] = []
  let note: string | undefined
  for (const m of text.matchAll(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:\s*(?:[\w$.]+\(\s*)?(?:"([^"\n]*)"|'([^'\n]*)'|`([^`$\n]*)`)(?:\s*\))?/g)) {
    const value = m[3] ?? m[4] ?? m[5]
    if (!label.some(l => l.text === fold(value) || (l.keys && keyMatch(value, l.keys, read.spaces)))) continue
    const open = m[1].startsWith('{') ? m.index : text.lastIndexOf('{', m.index)
    const close = open < 0 ? -1 : closeOf(text, open)
    if (close < m.index) continue
    const item = text.slice(open, close)
    const where = `${file.path}:${lineOf(text, m.index)}`
    if (/\btour\s*:/.test(item)) continue
    const href = [...item.matchAll(/\b(?:href|to|path|url|route|link)\s*:\s*["'`]([^"'`$]*)["'`]/g)][0]?.[1]
    if (href && control.to && !samePage(href, control.to)) continue
    // The tag that shows this field: {item.label}, {t(item.label)}, label={item.label}, {{ item.label }}.
    const field = new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\.${m[2].replace(/\$/g, '\\$')}\\b`)
    const showing = innermost(clicks.filter(t => fit(t, control, read) >= 0 && t.contentEnd - t.contentStart <= MAX_CONTENT && (
      piecesText(text, t).some(code => field.test(code)) || t.attrs.some(a => a.code && !NOT_TEXT.test(a.name) && field.test(a.value ?? '')))))
    // The same words somewhere in the data, with nothing that shows them as a link or button: no hint worth giving.
    if (!showing.length && !href) continue
    if (showing.length !== 1) { note ??= `its text is in a list at ${where}; give the item a field for the tag and pass it on as data-tour`; continue }
    const tag = showing[0]
    const own = attribute(tag, 'data-tour', ':data-tour')
    const variable = [...piecesText(text, tag), ...tag.attrs.filter(a => a.code).map(a => a.value ?? '')].map(c => field.exec(c)?.[1]).find(Boolean)!
    if (own && !new RegExp(`^${variable}\\.tour$`).test(own.value ?? '')) { note ??= `its text is in a list at ${where}, and the tag that shows it already has its own data-tour`; continue }
    // A declared item type would refuse the new field.
    const listStart = text.lastIndexOf('[', open)
    const head = text.slice(Math.max(0, listStart - 200), listStart)
    const typed = /\.tsx?$/.test(file.path) || /<script[^>]*\blang=["']ts/.test(text)
    if (listStart < 0 || (typed && (/:\s*[^=;\n]*=\s*(?:\w+\(\s*)?(?:\(\)\s*=>\s*)?$/.test(head) || /^\s*(as const|satisfies\b|as\s)/.test(text.slice(closeOf(text, listStart, '[', ']')))))) {
      note ??= `its text is in a list with a declared type at ${where}; add a "tour" field to the type and the items, and data-tour={${variable}.tour} to <${tag.name}>`
      continue
    }
    const after = m.index + m[0].length
    const vue = file.path.endsWith('.vue')
    const jsx = /\.([cm]?[jt]sx?|svelte|astro)$/.test(file.path)
    if (!vue && !jsx) { note ??= `its text is in a list at ${where}`; continue }
    found.push({
      path: file.path, line: lineOf(text, m.index), snippet: snippetOf(file.text, m.index), element: tag.name, component: isComponent(tag), key: `${file.path}@${m.index}`,
      insertions: [
        { path: file.path, at: after, text: `, tour: '${name}'` },
        ...(own ? [] : [{ path: file.path, at: tag.nameEnd, text: vue ? ` :data-tour="${variable}.tour"` : ` data-tour={${variable}.tour}` }])
      ]
    })
  }
  return { candidates: found, note }
}

/** The code pieces in a tag's content. */
function piecesText(text: string, tag: SourceTag): string[] {
  const content = text.slice(tag.contentStart, tag.contentEnd)
  const out: string[] = []
  for (let i = content.indexOf('{'); i >= 0; i = content.indexOf('{', i)) {
    const end = closeOf(content, i)
    if (end < 0) break
    out.push(content.slice(i, end))
    i = end
  }
  return out
}

/** Of tags inside each other, the inner one: <Trigger asChild><Button>Account</Button></Trigger> is the Button. */
const innermost = (tags: SourceTag[]) => tags.filter(t => !tags.some(o => o !== t && o.start >= t.contentStart && o.start < t.contentEnd))

function candidatesIn(read: ReadFile, place: DraftPlace, control: SeenControl, label: Label, page: (path: string, owner: string) => number): { candidates: Candidate[]; tagged?: string; note?: string } {
  const { file, text, tags } = read
  let tagged: string | undefined
  const hits: { tag: SourceTag; score: number }[] = []
  const saying = (tag: SourceTag) => saysOf(read, tag).reduce((best, { says, less }) => Math.max(best, textScore(says, label, read.spaces) - less), 0)
  if (control.kind === 'toggle') {
    // <label><input type="checkbox"> Text</label>, or a label that names the field with for/htmlFor.
    for (const caption of tags.filter(t => t.name === 'label')) {
      const score = saying(caption)
      if (!score) continue
      const id = attribute(caption, 'for', 'htmlFor')?.value
      for (const tag of tags) {
        const inside = tag.start >= caption.contentStart && tag.start < caption.contentEnd
        if (!inside && !(id && attribute(tag, 'id')?.value === id)) continue
        if (tag.name === 'input' ? /checkbox|radio/.test(attribute(tag, 'type')?.value ?? '') : isComponent(tag) && /switch|checkbox|radio|toggle/i.test(tag.name)) hits.push({ tag, score })
      }
    }
  }
  if (!hits.length) {
    for (const tag of read.clicks) {
      if (tag.name === 'input' && control.kind !== 'button') continue
      const score = saying(tag)
      const bonus = score > 0 ? fit(tag, control, read) : -1
      if (bonus >= 0) hits.push({ tag, score: score + bonus })
    }
  }
  const inner = new Set(innermost(hits.map(h => h.tag)))
  const candidates: Candidate[] = []
  for (const { tag, score } of hits) {
    if (!inner.has(tag)) continue
    const own = attribute(tag, 'data-tour', ':data-tour', '[attr.data-tour]')
    if (own) { tagged = `${file.path}:${lineOf(text, tag.start)} already has a data-tour that does not reach the page; let <${tag.name}> hand it on to its element`; continue }
    candidates.push({
      path: file.path, line: lineOf(text, tag.start), score: score + page(file.path, ownerOf(text, tag.start)),
      snippet: snippetOf(file.text, tag.start), element: tag.name, component: isComponent(tag), key: `${file.path}@${tag.start}`,
      insertions: [{ path: file.path, at: tag.nameEnd, text: ` data-tour="${place.tour}"` }]
    })
  }
  let note: string | undefined
  if (!candidates.length) {
    const list = fromList(read, label, place.tour, control)
    note = list.note
    for (const c of list.candidates) candidates.push({ ...c, score: 8 + page(file.path, ownerOf(text, c.insertions[0].at)) })
  }
  return { candidates, tagged, note }
}

/** For each suggested place, where its tag goes. `controls` is what the crawl saw, by tour name. */
export function findTags(places: DraftPlace[], controls: Record<string, SeenControl>, files: SourceFile[], translations: Translations = new Map()): Decision[] {
  const read: ReadFile[] = files.map(file => { const text = blankComments(file.text); const tags = readTags(text); return { path: file.path, file, text, tags, clicks: tags.filter(clickable), forms: tags.filter(t => /^form$/i.test(t.name)), dialogs: tags.filter(t => isDialog(t, tags)), spaces: spacesOf(text), says: new Map() } })
  const pageOf = pageFiles(read)
  const decisions = places.filter(p => p.suggested).map((place): Decision => {
    const base = { tour: place.tour, label: place.label ?? '', ...(place.route ? { route: place.route } : {}) }
    const control = controls[place.tour]
    if (!control || !place.label) return { ...base, status: 'missing', reason: 'the control has no text to look for' }
    const label = labelOf(place.label, translations)
    const page = pageOf(place.route)
    const all: Candidate[] = []
    let why: string | undefined
    for (const r of read) {
      const { candidates, tagged, note } = candidatesIn(r, place, control, label, page)
      all.push(...candidates)
      why ??= tagged ?? note
    }
    all.sort((a, b) => b.score - a.score)
    if (!all.length) return { ...base, status: 'missing', reason: why ?? 'no control with this text in the code' }
    if (all.length === 1 || all[0].score - all[1].score >= 3) return { ...base, status: 'found', candidate: all[0] }
    return { ...base, status: 'unclear', candidates: all.filter(c => c.score > all[0].score - 3).slice(0, 6), reason: 'more than one control in the code fits' }
  })
  return settle(decisions)
}

/** One tag in the code cannot carry two names: where two places were led to the same one, neither is changed. */
export function settle(decisions: Decision[]): Decision[] {
  const uses = new Map<string, number>()
  for (const d of decisions) if (d.status === 'found') uses.set(d.candidate.key, (uses.get(d.candidate.key) ?? 0) + 1)
  return decisions.map(d => d.status === 'found' && uses.get(d.candidate.key)! > 1
    ? { tour: d.tour, label: d.label, ...(d.route ? { route: d.route } : {}), status: 'missing', reason: `${d.candidate.path}:${d.candidate.line} makes this control on more than one page; give the component a prop for its tag` }
    : d)
}

/** The insertions of all found places, each once. */
export function insertionsOf(decisions: Decision[]): Insertion[] {
  const all = new Map<string, Insertion>()
  for (const d of decisions) if (d.status === 'found') for (const i of d.candidate.insertions) all.set(`${i.path}@${i.at}@${i.text}`, i)
  return [...all.values()]
}

/** Where a component of the app is declared, as path:line; null for one from a package. */
export function declarationOf(name: string, files: SourceFile[]): string | null {
  const own = name.split('.')[0].replace(/[^\w$]/g, '')
  const declared = new RegExp(`(?:function|class)\\s+${own}\\b|(?:const|let|var)\\s+${own}\\s*[=:]`)
  for (const f of files) { const m = declared.exec(f.text); if (m) return `${f.path}:${lineOf(f.text, m.index)}` }
  const single = files.find(f => /\.(vue|svelte|astro)$/.test(f.path) && f.path.split('/').pop()!.replace(/\.\w+$/, '') === own)
  return single ? single.path : null
}

export function applyInsertions(text: string, insertions: Insertion[]): string {
  return [...insertions].sort((a, b) => b.at - a.at).reduce((t, i) => t.slice(0, i.at) + i.text + t.slice(i.at), text)
}

/** The changed lines, file by file. An insertion never adds a line, so old and new lines pair up. */
export function formatDiff(files: SourceFile[], insertions: Insertion[]): string {
  const out: string[] = []
  for (const file of files) {
    const own = insertions.filter(i => i.path === file.path)
    if (!own.length) continue
    const before = file.text.split(/\r?\n/)
    const after = applyInsertions(file.text, own).split(/\r?\n/)
    out.push(`${file.path}`)
    before.forEach((line, i) => { if (line !== after[i]) out.push(`  ${String(i + 1).padStart(4)} - ${line.trim()}`, `       + ${after[i].trim()}`) })
  }
  return out.join('\n')
}

/** Writes the changes. All files are compared with what was read first: when one changed meanwhile, nothing is written. */
export function writeInsertions(root: string, files: SourceFile[], insertions: Insertion[]): string[] {
  const changed = files.filter(f => insertions.some(i => i.path === f.path))
  for (const f of changed) if (readFileSync(join(root, f.path), 'utf8') !== f.text) throw new Error(`${f.path} changed while the scan ran; nothing was written, run it again`)
  for (const f of changed) writeFileSync(join(root, f.path), applyInsertions(f.text, insertions.filter(i => i.path === f.path)))
  return changed.map(f => f.path)
}
