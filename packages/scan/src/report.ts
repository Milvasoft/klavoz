import type { DraftPlace } from './places.js'
import type { ScanResult } from './scan.js'
import type { Decision } from './tagger.js'

/** The map file: one place per line, like a hand-written one, so a diff stays readable. */
export function mapJson(places: DraftPlace[]): string {
  if (!places.length) return '{\n  "places": []\n}\n'
  return `{\n  "places": [\n${places.map(p => `    ${JSON.stringify(p).replace(/","/g, '", "').replace(/":/g, '": ').replace(/,"/g, ', "')}`).join(',\n')}\n  ]\n}\n`
}

/** What the run found, for a person: pages, places, the controls that still need a tag, what was left alone. */
export function formatReport(result: ScanResult, out?: string, applied: string[] = []): string {
  const lines: string[] = []
  const tagged = result.places.filter(p => !p.suggested && !applied.includes(p.tour))
  const suggested = result.places.filter(p => p.suggested)
  lines.push(`Pages visited: ${result.pages.length}`)
  for (const p of result.pages) lines.push(`  ${p.route}${p.title ? `  "${p.title}"` : ''}`)
  lines.push('', `Places found: ${result.places.length} (${tagged.length} already tagged, ${applied.length ? `${applied.length} tagged now, ` : ''}${suggested.length} need a data-tour)`)
  if (suggested.length) {
    lines.push('', 'Add these data-tour attributes (or rename them in the map first):')
    for (const p of suggested) lines.push(`  ${p.route ?? '(every page)'}  "${p.label}"  ->  data-tour="${p.tour}"`)
  }
  if (result.skipped.length) {
    lines.push('', 'Not clicked or followed (deny list):')
    for (const s of result.skipped) lines.push(`  ${s.route}  "${s.label}": ${s.reason}`)
  }
  if (result.notes.length) lines.push('', 'Notes:', ...result.notes.map(n => `  ${n}`))
  if (result.errors.length) lines.push('', 'Errors:', ...result.errors.map(e => `  ${e}`))
  const todo = result.places.some(p => p.does?.startsWith('TODO'))
  const steps = [
    todo ? 'write each "does" (the TODO lines) in the words users ask with' : 'read each "does" as a user would',
    ...(suggested.length ? ['add the suggested tags to the code, drop the "suggested" fields'] : []),
    'then run klavoz-server check'
  ]
  lines.push('', `Next: ${out ? `review ${out}: ` : ''}${steps.join(', ')}.`)
  return lines.join('\n')
}

/** What the tagger could not place, and why. */
export function formatDecisions(decisions: Decision[]): string {
  const lines: string[] = []
  const open = decisions.filter(d => d.status !== 'found')
  if (open.length) lines.push('Not placed in the code (tag these by hand):')
  for (const d of open) {
    lines.push(`  ${d.route ?? '(every page)'}  "${d.label}"  ->  data-tour="${d.tour}": ${d.reason}`)
    if (d.status === 'unclear') for (const c of d.candidates) lines.push(`      ${c.path}:${c.line}  <${c.element}>`)
  }
  return lines.join('\n')
}
