import { describe, expect, it } from 'vitest'
import { applyEvent, tourTotals } from '../src/lib/log.js'
import type { ExtEvent, TourLog } from '../src/shared/types.js'

const metrics = (over: Partial<{ cost: number | null; inventedTarget: boolean }> = {}) => ({
  modelMs: 1000, inputTokens: 2500, outputTokens: 200, cost: 0.001, model: 'mock/fast', inventedTarget: false, ...over
})
const step = (n: number, done = false, over = {}): ExtEvent => ({
  kind: 'tour:step', tourId: 't1', number: n, screenMs: 20, elements: 12, mode: 'tagged',
  step: { target: `e${n}`, text: `Step ${n}`, waitFor: 'click', done, metrics: metrics(over) }, targetLabel: `Label ${n}`, at: n
})

describe('tour log', () => {
  it('folds start, steps, outcomes and end', () => {
    let logs: TourLog[] = []
    logs = applyEvent(logs, { kind: 'tour:start', tourId: 't1', goal: 'add a contact', at: 0 })
    logs = applyEvent(logs, step(1))
    logs = applyEvent(logs, step(2, false, { inventedTarget: true, cost: null }))
    logs = applyEvent(logs, { kind: 'tour:outcomes', tourId: 't1', outcomes: ['done'] })
    logs = applyEvent(logs, step(3, true))
    logs = applyEvent(logs, { kind: 'tour:outcomes', tourId: 't1', outcomes: ['done', 'offtrack'] })
    logs = applyEvent(logs, { kind: 'tour:end', tourId: 't1', outcome: 'done', goalReached: true, steps: 3, at: 9 })

    expect(logs).toHaveLength(1)
    const log = logs[0]
    expect(log.goal).toBe('add a contact')
    expect(log.steps.map(s => s.outcome)).toEqual(['done', 'offtrack', 'goal'])
    expect(log.steps[0].targetLabel).toBe('Label 1')
    expect(log.end?.goalReached).toBe(true)
    expect(tourTotals(log)).toEqual({ modelMs: 3000, screenMs: 60, inputTokens: 7500, outputTokens: 600, cost: 0.002, invented: 1 })
  })

  it('keeps the newest tour first and records errors', () => {
    let logs: TourLog[] = []
    logs = applyEvent(logs, { kind: 'tour:start', tourId: 'a', goal: 'one', at: 0 })
    logs = applyEvent(logs, { kind: 'tour:start', tourId: 'b', goal: 'two', at: 1 })
    logs = applyEvent(logs, { kind: 'tour:error', tourId: 'b', message: 'server down' })
    expect(logs.map(l => l.tourId)).toEqual(['b', 'a'])
    expect(logs[0].error).toBe('server down')
  })
})
