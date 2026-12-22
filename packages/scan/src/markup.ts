/**
 * Reads the tags in source code: JSX, Vue, Svelte, Angular templates, Razor, plain HTML. It is a tolerant reader, not a
 * parser per language: it finds opening tags, their attributes and what stands between them and their closing tag. It
 * only has to be sure about where a tag's name ends, since that is the one place the tagger writes to.
 */

export interface Attribute {
  name: string
  /** The text of a quoted value, or the code of a {…} value; null for an attribute without a value. */
  value: string | null
  /** The value is code: {…}, or a bound attribute (:to, [href], @click, v-bind). */
  code: boolean
}

export interface SourceTag {
  name: string
  /** Where "<" is. */
  start: number
  /** Just after the name: a new attribute goes here. */
  nameEnd: number
  /** Just after ">". */
  openEnd: number
  attrs: Attribute[]
  /** {...props} or v-bind="props": attributes that are not visible here. */
  spread: boolean
  /** What is between the opening and the closing tag; empty for <x />, void tags and tags that are never closed. */
  contentStart: number
  contentEnd: number
}

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr'])

/** Comments become spaces, so code that is commented out is never tagged and every position stays the same. */
export function blankComments(text: string): string {
  const blank = (s: string) => s.replace(/[^\r\n]/g, ' ')
  return text
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/@\*[\s\S]*?\*@/g, blank)
    // Only where a comment can start: "image/*" in a string is none.
    .replace(/(^|[\s{(;,>])(\/\*[\s\S]*?\*\/)/g, (_, before: string, comment: string) => before + blank(comment))
    .replace(/^[ \t]*\/\/.*$/gm, blank)
}

/** The position after the bracket that closes the one at `at`, or -1. Quoted text inside is skipped. */
export function closeOf(text: string, at: number, open = '{', close = '}'): number {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '"' || c === "'") {
      // An apostrophe in plain text ("don't") has no partner on its line.
      const end = text.indexOf(c, i + 1)
      const line = text.indexOf('\n', i + 1)
      if (end > 0 && (line < 0 || end < line)) i = end
    } else if (c === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > 0) i = end
    } else if (c === open) depth++
    else if (c === close && --depth === 0) return i + 1
  }
  return -1
}

/** Every opening tag of a file, in order. `text` should have its comments blanked. */
export function readTags(text: string): SourceTag[] {
  const tags: SourceTag[] = []
  const stack: SourceTag[] = []
  const at = /<(\/?)([A-Za-z][\w.:-]*)/g
  for (let m = at.exec(text); m; m = at.exec(text)) {
    // useState<string>, Array<Row>: a type, not a tag.
    if (m.index > 0 && /[\w$)\]]/.test(text[m.index - 1]) && !m[1] && isGeneric(text, m.index)) continue
    if (m[1]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name !== m[2]) continue
        stack[i].contentEnd = m.index
        stack.length = i
        break
      }
      continue
    }
    const tag = readTag(text, m.index, m[2])
    if (!tag) continue
    tags.push(tag.tag)
    if (!tag.selfClosing && !VOID.has(tag.tag.name)) stack.push(tag.tag)
  }
  return tags
}

/** <Name directly after a word: text before a tag ("Hello<b>") or a type argument. A type is not followed by an attribute or a closing tag. */
function isGeneric(text: string, at: number): boolean {
  const name = /^<([A-Za-z][\w.:-]*)/.exec(text.slice(at, at + 80))![1]
  const after = text[at + 1 + name.length]
  if (after !== '>' && !/\s/.test(after ?? '')) return true
  return !text.includes(`</${name}>`)
}

function readTag(text: string, start: number, name: string): { tag: SourceTag; selfClosing: boolean } | null {
  const nameEnd = start + 1 + name.length
  if (!/[\s/>]/.test(text[nameEnd] ?? '')) return null
  const attrs: Attribute[] = []
  let spread = false
  let i = nameEnd
  const done = (end: number, selfClosing: boolean) =>
    ({ tag: { name, start, nameEnd, openEnd: end, attrs, spread, contentStart: end, contentEnd: end }, selfClosing })
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) { i++; continue }
    if (c === '>') return done(i + 1, false)
    if (c === '/') { if (text[i + 1] === '>') return done(i + 2, true); i++; continue }
    if (c === '<') return null
    if (c === '{') {
      const end = closeOf(text, i)
      if (end < 0) return null
      const inner = text.slice(i + 1, end - 1).trim()
      if (inner.startsWith('...')) spread = true
      // Svelte's short form: {href}
      else if (/^[\w$]+$/.test(inner)) attrs.push({ name: inner, value: inner, code: true })
      i = end
      continue
    }
    const word = /^[^\s=/>{<"'`]+/.exec(text.slice(i, i + 200))?.[0]
    if (!word) return null
    i += word.length
    const equals = /^\s*=\s*/.exec(text.slice(i, i + 200))?.[0]
    const bound = /^(:|@|#|\(|\[|\*|v-|on:|bind:)/.test(word)
    if (word === 'v-bind') spread = true
    if (!equals) { attrs.push({ name: word, value: null, code: bound }); continue }
    i += equals.length
    const q = text[i]
    if (q === '"' || q === "'") {
      const end = text.indexOf(q, i + 1)
      if (end < 0) return null
      attrs.push({ name: word, value: text.slice(i + 1, end), code: bound })
      i = end + 1
    } else if (q === '{') {
      const end = closeOf(text, i)
      if (end < 0) return null
      attrs.push({ name: word, value: text.slice(i + 1, end - 1).trim(), code: true })
      i = end
    } else {
      const bare = /^[^\s>]+/.exec(text.slice(i, i + 500))?.[0]
      if (!bare) return null
      attrs.push({ name: word, value: bare, code: bound })
      i += bare.length
    }
  }
  return null
}

export const attribute = (tag: SourceTag, ...names: string[]): Attribute | undefined => tag.attrs.find(a => names.includes(a.name))

/** The quoted strings in a piece of code: t('nav.orders') → nav.orders. */
export function literals(code: string): string[] {
  return [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$\\]*)`/g)].map(m => (m[1] ?? m[2] ?? m[3]).replace(/\\(['"])/g, '$1'))
}
