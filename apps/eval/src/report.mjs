// The summary and the markdown table of a run.

const median = list => {
  if (!list.length) return null
  const s = [...list].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

export function summarize(results, meta = {}) {
  const reached = results.filter(r => r.reached)
  const stepMs = results.flatMap(r => r.trace.filter(t => typeof t.modelMs === 'number').map(t => t.modelMs))
  const costs = results.map(r => r.cost).filter(c => c != null)
  const byMode = {}
  for (const r of results) {
    const m = byMode[r.mode] ??= { goals: 0, reached: 0 }
    m.goals += 1
    if (r.reached) m.reached += 1
  }
  return {
    ...meta,
    goals: results.length,
    reached: reached.length,
    successRate: results.length ? reached.length / results.length : 0,
    byMode,
    steps: results.reduce((n, r) => n + r.steps, 0),
    avgStepsWhenReached: reached.length ? Number((reached.reduce((n, r) => n + r.steps, 0) / reached.length).toFixed(1)) : null,
    modelMs: results.reduce((n, r) => n + r.modelMs, 0),
    medianStepMs: median(stepMs),
    inputTokens: results.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens: results.reduce((n, r) => n + r.outputTokens, 0),
    cost: costs.length ? Number(costs.reduce((a, b) => a + b, 0).toFixed(6)) : null,
    harnessErrors: results.filter(r => r.harnessError).length,
    invalidTargets: results.reduce((n, r) => n + r.trace.filter(t => t.invalidTarget).length, 0)
  }
}

const money = c => (c == null ? '–' : `$${c.toFixed(4)}`)
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function markdown(summary, results) {
  const pct = (summary.successRate * 100).toFixed(0)
  const lines = [
    `## Klavoz tour eval: ${summary.reached}/${summary.goals} goals reached (${pct}%)`,
    '',
    `Model \`${summary.model ?? '?'}\` · ${summary.date ?? ''} · ${summary.steps} steps · median ${summary.medianStepMs ?? '–'} ms of model time a step · ` +
      `${summary.inputTokens.toLocaleString('en-US')} in / ${summary.outputTokens.toLocaleString('en-US')} out tokens · ${money(summary.cost)}`,
    '',
    `By mode: ${Object.entries(summary.byMode).map(([m, v]) => `${m} ${v.reached}/${v.goals}`).join(', ')}` +
      (summary.harnessErrors ? ` · **${summary.harnessErrors} harness errors**` : '') +
      (summary.invalidTargets ? ` · ${summary.invalidTargets} steps pointed at an element that was not there` : ''),
    '',
    '| Goal | Mode | Start | Reached | Outcome | Steps | Model ms | Tokens in / out | Cost |',
    '|---|---|---|---|---|---:|---:|---:|---:|'
  ]
  for (const r of results) {
    const outcome = r.harnessError ? `harness-error: ${r.harnessError.slice(0, 80)}` : r.error ? `${r.outcome}: ${r.error.slice(0, 80)}` : r.outcome
    lines.push(`| ${cell(r.goal)} | ${r.mode} | \`${r.start}\` | ${r.reached ? 'yes' : 'no'} | ${cell(outcome)} | ${r.steps} | ${r.modelMs} | ${r.inputTokens} / ${r.outputTokens} | ${money(r.cost)} |`)
  }
  return lines.join('\n') + '\n'
}

/** Why the run fails, or null. */
export function verdict(summary, results, { minSuccess = 0, smoke = false } = {}) {
  const problems = []
  if (summary.harnessErrors) problems.push(`${summary.harnessErrors} goals failed in the harness itself`)
  if (smoke) {
    const silent = results.filter(r => !r.harnessError && r.steps === 0)
    if (silent.length) problems.push(`no tour step at all for ${silent.map(r => r.id).join(', ')}`)
    const acted = results.some(r => r.trace.some(t => t.action && !/^nothing/.test(t.action)))
    if (!acted) problems.push('the simulated user did nothing in any goal')
  }
  if (summary.successRate < minSuccess) problems.push(`success rate ${(summary.successRate * 100).toFixed(0)}% is under ${(minSuccess * 100).toFixed(0)}%`)
  return problems.length ? problems.join('; ') : null
}
