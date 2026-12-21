import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import type { AppPlace } from '@klavoz/protocol'
import { checkMap } from './map.js'

const CODE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.html', '.cshtml', '.razor', '.php', '.erb', '.ejs', '.hbs', '.twig', '.liquid'])
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'bin', 'obj', 'coverage', 'vendor', 'test', 'tests', '__tests__'])
const TEST_FILE = /\.(test|spec|stories)\.\w+$/

export interface CodeFile { path: string; text: string }

export interface CheckResult {
  /** The map says something the code does not back: a tour would go wrong. */
  errors: string[]
  /** Worth a look: a tag that is not in the map, or whose name is only known at run time. */
  warnings: string[]
  tags: number
}

/** The app's own source files under a folder. */
export function readCode(root: string): CodeFile[] {
  const files: CodeFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(path) }
      else if (CODE.has(extname(entry.name)) && !TEST_FILE.test(entry.name)) files.push({ path: relative(root, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') })
    }
  }
  walk(root)
  return files
}

/** Compares the map with the tags in the code. */
export function checkPlaces(places: AppPlace[], files: CodeFile[]): CheckResult {
  const errors: string[] = []
  const warnings: string[] = []
  const tags = new Map<string, string>()
  const fields = new Set<string>()
  for (const { path, text } of files) {
    const at = (index: number) => `${path}:${text.slice(0, index).split('\n').length}`
    // data-tour="x", data-tour={'x'}, :data-tour="'x'"
    // A form's fields and its save button are seen once the form is open, so the map does not need them.
    const inForm = (index: number) => {
      const start = text.lastIndexOf('<', index)
      const tag = text.slice(start, index + 300).split(/<(?=\w)/, 2).join('<')
      return /^<(input|select|textarea)\b/i.test(tag) || /\btype\s*=\s*\{?["']submit["']/.test(tag)
    }
    for (const m of text.matchAll(/(?<![\w-])data-tour\s*=\s*(?:\{\s*)?(?:"\s*'([^'"]+)'\s*"|"([^"{}<]+)"|'([^'{}<]+)'|`([^`$]+)`)/g)) {
      const name = m[1] ?? m[2] ?? m[3] ?? m[4]
      // A bound attribute holds code, not a name.
      if (/[:\]]$/.test(text.slice(Math.max(0, m.index - 1), m.index)) && !m[1]) continue
      if (!tags.has(name)) tags.set(name, at(m.index))
      if (inForm(m.index)) fields.add(name)
    }
    for (const m of text.matchAll(/(?<![\w-])data-tour\s*=\s*\{?\s*`[^`]*\$\{/g)) warnings.push(`${at(m.index)}: this tag's name is made at run time; give the control one fixed name`)
  }

  const known = new Set(places.map(p => p.tour))
  // A tag may reach the element through a component's prop, so any quoted use of the name counts.
  const inCode = (name: string) => tags.has(name) || files.some(f => f.text.includes(`"${name}"`) || f.text.includes(`'${name}'`) || f.text.includes(`\`${name}\``))
  const map = checkMap(places, p => inCode(p.tour) ? [] : [`${p.tour}: in the map, but no such tag in the code`])
  errors.push(...map.errors)
  warnings.push(...map.warnings)
  for (const [name, at] of tags) if (!known.has(name) && !fields.has(name)) warnings.push(`${at}: tag "${name}" is not in the map`)
  return { errors, warnings, tags: tags.size }
}
