/** Which source files make a page: read from the router, the file names and the imports, so "Edit" on /apps is looked for there first. */
import { attribute, type SourceTag } from './markup.js'
import { singular } from './names.js'
import { fold } from './translations.js'

export interface CodeFile { path: string; text: string; tags: SourceTag[] }

const baseName = (path: string) => path.split('/').pop()!.replace(/\.\w+$/, '')
const wordsOf = (s: string) => fold(s.replace(/([a-z0-9])([A-Z])/g, '$1 $2')).split(/[^a-z0-9]+/).filter(Boolean).map(singular)
/** /projects/:id/edit and projects/[id]/edit are the same page. */
const shape = (route: string) => route.split('/').filter(Boolean).filter(p => !/^\(.*\)$/.test(p)).map(p => (/^(:|\[|\{|\$)/.test(p) ? ':' : p.toLowerCase()))

/** The router's own words: <Route path="/apps" element={<AppList />}>, { path: '/apps', component: AppList }. */
function routerEntries(files: CodeFile[]): { path: string; component: string }[] {
  const found: { path: string; component: string }[] = []
  for (const f of files) {
    for (const tag of f.tags) {
      const path = attribute(tag, 'path')?.value
      if (!path || !/Route$/.test(tag.name)) continue
      const element = attribute(tag, 'element', 'component', 'Component', 'render')?.value ?? ''
      // The page is the innermost: <Guard><AppList /></Guard>.
      const names = [...element.matchAll(/<([A-Z]\w*)/g)].map(m => m[1])
      const component = names.pop() ?? /^[A-Z]\w*$/.exec(element)?.[0]
      if (component) found.push({ path: path.replace(/^["'`]|["'`]$/g, ''), component })
    }
    for (const m of f.text.matchAll(/\bpath\s*:\s*["'`]([^"'`$]*)["'`]([^{}]{0,300}?)\b(?:element|component|Component|lazy|loadComponent)\s*:\s*([^\n]{0,160})/g)) {
      const names = [...m[3].matchAll(/<([A-Z]\w*)/g)].map(x => x[1])
      const component = names.pop() ?? /^([A-Z]\w*)/.exec(m[3])?.[1] ?? /import\(\s*["'`][^"'`]*?([\w-]+)(?:\.\w+)?["'`]/.exec(m[3])?.[1]
      if (component) found.push({ path: m[1], component })
    }
  }
  return found
}

function importsOf(file: CodeFile, byPath: Map<string, CodeFile>): CodeFile[] {
  const dir = file.path.split('/').slice(0, -1)
  const out: CodeFile[] = []
  for (const m of file.text.matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.{1,2}\/[^"']+|@\/[^"']+|~\/[^"']+)["']/g)) {
    const parts = /^[@~]\//.test(m[1]) ? [] : [...dir]
    for (const p of m[1].replace(/^[@~]\//, '').split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
    const path = parts.join('/').replace(/\.(m?[jt]sx?|vue|svelte)$/, '')
    const hit = byPath.get(path) ?? byPath.get(`${path}/index`)
    if (hit && hit !== file) out.push(hit)
  }
  return out
}

/** Files that make what is on every page. */
const FRAME = new Set(['layout', 'nav', 'navbar', 'navigation', 'sidebar', 'header', 'footer', 'topbar', 'shell', 'chrome', 'menu', 'frame'])

/**
 * For a route: how much each file has to do with its page. 6 the page itself, 4 what it imports, 3 only named
 * like it. Without a route (on every page): 3 for the app's frame. */
export function pageFiles(files: CodeFile[]): (route: string | undefined) => (path: string, owner: string) => number {
  const entries = routerEntries(files)
  const byPath = new Map(files.map(f => [f.path.replace(/\.\w+$/, ''), f]))
  const known = new Map<string, (path: string, owner: string) => number>()
  return route => {
    if (!route) return (path, owner) => ([...wordsOf(path), ...wordsOf(owner)].some(w => FRAME.has(w)) ? 3 : 0)
    const had = known.get(route)
    if (had) return had
    const want = shape(route)
    // A nested route only holds its own end of the address: the longest one that fits wins.
    const fitting = entries.map(e => ({ ...e, parts: shape(e.path) }))
      .filter(e => e.parts.length ? e.parts.length <= want.length && e.parts.every((p, i) => p === want[want.length - e.parts.length + i]) && e.parts.some(p => p !== ':' && p !== '*') : !want.length)
    const longest = Math.max(0, ...fitting.map(e => e.parts.length))
    const components = new Set(fitting.filter(e => e.parts.length === longest).map(e => e.component))
    const pages = files.filter(f => components.has(baseName(f.path)) || (/^(index|page)$/i.test(baseName(f.path)) && components.has(f.path.split('/').at(-2) ?? '')))
    const own = new Set(pages.map(f => f.path))
    const near = new Set(pages.flatMap(f => importsOf(f, byPath)).map(f => f.path))
    const last = route.split(/[/#]+/).filter(p => p && !p.startsWith(':')).pop()
    const words = last ? wordsOf(last) : ['home']
    const result = (path: string, owner: string) => {
      if (own.has(path) || components.has(owner)) return 6
      if (near.has(path)) return 4
      const have = new Set([...wordsOf(path), ...wordsOf(owner)])
      return words.every(w => have.has(w)) ? 3 : 0
    }
    known.set(route, result)
    return result
  }
}
