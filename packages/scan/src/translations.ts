/** The app's own translation files: which key says "Orders", so t('nav.orders') in the code is recognised as that label. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative } from 'node:path'

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'bin', 'obj', 'coverage', 'vendor'])
const FOLDER = /(^|[\\/])(locales?|i18n|lang|langs|languages|translations?|messages|dictionaries)[\\/]/i
const LANGUAGE = /^([a-z]{2,3}([-_][A-Za-z]{2,4})?|messages([._-][\w-]+)?|translations?)$/
const MAX_BYTES = 3_000_000

/** A key and the file it is in, when that file is one part of the texts ("orders" for locales/en/orders.json). */
export interface TextKey { key: string; space: string | null }
/** Text (folded) → the keys that say it, in any language. */
export type Translations = Map<string, TextKey[]>

/** Same text for comparing: case, accents, spacing and the Turkish ı/i do not count. */
export function fold(text: string): string {
  return text.replace(/[İIı]/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** The folder of the nearest package.json above `src`, where locales/ and public/ usually are; `src` itself without one. */
export function projectRoot(src: string): string {
  for (let dir = src; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir
    if (dirname(dir) === dir) return src
  }
}

export function readTranslations(root: string): Translations {
  const found: Translations = new Map()
  let space: string | null = null
  const add = (key: string, value: string) => {
    const k = fold(value)
    if (!k || k.length > 120) return
    const keys = found.get(k) ?? []
    if (!keys.some(x => x.key === key && x.space === space)) keys.push({ key, space })
    found.set(k, keys)
  }
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(path); continue }
      const ext = extname(entry.name)
      if (!['.json', '.ts', '.js', '.mjs'].includes(ext)) continue
      const inFolder = FOLDER.test(`/${relative(root, path)}`)
      if (!inFolder && !(ext === '.json' && LANGUAGE.test(basename(entry.name, ext)))) continue
      if (statSync(path).size > MAX_BYTES) continue
      const text = readFileSync(path, 'utf8')
      const name = basename(entry.name, ext)
      space = LANGUAGE.test(name) || name === 'index' ? null : name
      if (ext === '.json') { try { flatten(JSON.parse(text.replace(/^\ufeff/, '')), '', add) } catch { /* not a translation file */ } }
      else flattenCode(text, add)
    }
  }
  walk(root)
  return found
}

function flatten(value: unknown, path: string, add: (key: string, value: string) => void) {
  if (typeof value === 'string') { if (path) add(path, value) }
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) flatten(v, path ? `${path}.${k}` : k, add)
}

/** Objects in a .ts or .js file: { nav: { orders: 'Orders' } } gives nav.orders. */
function flattenCode(text: string, add: (key: string, value: string) => void) {
  const path: string[] = []
  const token = /(?:(["'`]?)([\w$.-]+)\1\s*:\s*)?(?:(\{)|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$]*)`)|(\})/g
  for (const m of text.matchAll(token)) {
    if (m[7]) path.pop()
    else if (m[3]) path.push(m[2] ?? '')
    else if (m[2]) add([...path.filter(Boolean), m[2]].join('.'), m[4] ?? m[5] ?? m[6] ?? '')
  }
}

/** The parts a file says it uses: useTranslation('orders'), useTranslations('nav'), getTranslations(['a', 'b']). */
export function spacesOf(code: string): string[] {
  return [...code.matchAll(/\b(?:use|get|with)\w*(?:Translations?|I18n|Intl)\w*\(\s*(?:\{[^}]*?(?:namespace|ns)\s*:\s*)?(\[[^\]]*\]|["'][^"']+["'])/g)]
    .flatMap(m => [...m[1].matchAll(/["']([^"']+)["']/g)].map(x => x[1]))
}

/**
 * How well a string in the code names one of the keys: 2 the whole key, from a part the file uses; 1 only its end; 0 not.
 * Many parts have a "list.new": without a look at the part, every "New" button of the app would fit.
 */
export function keyMatch(literal: string, keys: TextKey[], spaces: string[]): 0 | 1 | 2 {
  // i18next: "common:nav.orders"
  const colon = literal.indexOf(':')
  const named = colon > 0 ? literal.slice(0, colon) : null
  const bare = colon > 0 ? literal.slice(colon + 1) : literal
  let best: 0 | 1 | 2 = 0
  for (const { key, space } of keys) {
    const used = named ? [named] : spaces
    if (space && used.length && !used.includes(space)) {
      // A shared part can be the default of the whole app.
      if (named || !/^(common|global|shared|translation)$/i.test(space)) continue
    }
    if (key === bare || used.some(s => key === `${s}.${bare}`)) return 2
    if (key.endsWith(`.${bare}`) || bare.endsWith(`.${key}`)) best = 1
  }
  return best
}
