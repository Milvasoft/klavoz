import type { DraftPlace } from './places.js'
import type { ScanResult } from './scan.js'

/** The map file: one place per line, like a hand-written one, so a diff stays readable. */
export function mapJson(places: DraftPlace[]): string {
  if (!places.length) return '{\n  "places": []\n}\n'
  return `{\n  "places": [\n${places.map(p => `    ${JSON.stringify(p).replace(/","/g, '", "').replace(/":/g, '": ').replace(/,"/g, ', "')}`).join(',\n')}\n  ]\n}\n`
}

/** What the run found, for a person: pages, places, the controls that still need a tag, what was left alone. */
export function formatReport(result: ScanResult, out?: string): string {
  const lines: string[] = []
  const tagged = result.places.filter(p => !p.suggested)
  const suggested = result.places.filter(p => p.suggested)
  lines.push(`Pages visited: ${result.pages.length}`)
  for (const p of result.pages) lines.push(`  ${p.route}${p.title ? `  "${p.title}"` : ''}`)
  lines.push('', `Places found: ${result.places.length} (${tagged.length} already tagged, ${suggested.length} need a data-tour)`)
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
  lines.push('', `Next: ${out ? `review ${out}: ` : ''}write each "does" (the TODO lines) in the words users ask with, add the suggested tags to the code, drop the "suggested" fields, then run klavoz-server check.`)
  return lines.join('\n')
}
