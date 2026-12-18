import type { ExtEvent, TourLog } from '../shared/types.js'

export const MAX_TOURS = 30

function find(logs: TourLog[], tourId: string): TourLog {
  let log = logs.find(l => l.tourId === tourId)
  if (!log) {
    log = { tourId, goal: '', startedAt: Date.now(), steps: [] }
    logs.unshift(log)
  }
  return log
}

/** Folds one content-script event into the tab's tour log (newest tour first). Returns the same array, changed. */
export function applyEvent(logs: TourLog[], ev: ExtEvent): TourLog[] {
  switch (ev.kind) {
    case 'tour:start': {
      const existing = logs.find(l => l.tourId === ev.tourId)
      if (existing) existing.goal = ev.goal
      else logs.unshift({ tourId: ev.tourId, goal: ev.goal, startedAt: ev.at, steps: [] })
      break
    }
    case 'tour:step': {
      const log = find(logs, ev.tourId)
      const step = {
        number: ev.number,
        text: ev.step.text,
        target: ev.step.target,
        targetLabel: ev.targetLabel,
        waitFor: ev.step.waitFor,
        done: ev.step.done,
        outcome: null,
        screenMs: ev.screenMs,
        elements: ev.elements,
        mode: ev.mode,
        metrics: ev.step.metrics,
        at: ev.at
      }
      if (ev.mode === 'recorded' && ev.previous) {
        // A recording asks no server, so the step itself says what happened to the one before.
        const before = log.steps[log.steps.length - 1]
        if (before) before.outcome = ev.previous
      }
      const i = log.steps.findIndex(s => s.number === ev.number)
      if (i >= 0) log.steps[i] = { ...step, outcome: log.steps[i].outcome }
      else log.steps.push(step)
      break
    }
    case 'tour:outcomes': {
      const log = find(logs, ev.tourId)
      ev.outcomes.forEach((o, i) => {
        const s = log.steps[i]
        if (s && o) s.outcome = o
      })
      break
    }
    case 'tour:end': {
      const log = find(logs, ev.tourId)
      log.end = { outcome: ev.outcome, goalReached: ev.goalReached, steps: ev.steps, at: ev.at }
      const last = log.steps[log.steps.length - 1]
      if (last && !last.outcome) last.outcome = ev.goalReached ? 'goal' : ev.outcome
      break
    }
    case 'tour:error': {
      find(logs, ev.tourId).error = ev.message
      break
    }
    default:
      return logs
  }
  if (logs.length > MAX_TOURS) logs.length = MAX_TOURS
  return logs
}

/** Totals of one tour for the log header. */
export function tourTotals(log: TourLog): { modelMs: number; screenMs: number; inputTokens: number; outputTokens: number; cost: number | null; invented: number } {
  let modelMs = 0, screenMs = 0, inputTokens = 0, outputTokens = 0, invented = 0
  let cost: number | null = null
  for (const s of log.steps) {
    modelMs += s.metrics.modelMs
    screenMs += s.screenMs
    inputTokens += s.metrics.inputTokens ?? 0
    outputTokens += s.metrics.outputTokens ?? 0
    if (s.metrics.cost != null) cost = (cost ?? 0) + s.metrics.cost
    if (s.metrics.inventedTarget) invented++
  }
  return { modelMs, screenMs, inputTokens, outputTokens, cost, invented }
}
