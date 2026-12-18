// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { applyEvent } from '../src/lib/log.js'
import { findRecorded, isTyped, liveTourOf, stepText } from '../src/lib/replay.js'
import type { RecordedStep, TourLog } from '../src/shared/types.js'

const step = (s: Partial<RecordedStep>): RecordedStep => ({ selector: 'main > button:nth-of-type(1)', label: 'Save', role: 'button', tagName: 'button', route: '/', ...s })
const all = () => true
afterEach(() => { document.body.innerHTML = '' })

describe('playing a recording', () => {
  it('says what to do with each kind of element', () => {
    expect(stepText(step({}))).toBe('Click "Save".')
    expect(stepText(step({ tagName: 'input', role: 'input:email', label: 'E-mail' }))).toBe('Fill in "E-mail".')
    expect(stepText(step({ tagName: 'select', role: 'combobox', label: 'Stage' }), 'tr-TR')).toBe('"Stage" için bir seçim yap.')
    expect(isTyped(step({ tagName: 'input', role: 'input:checkbox' }))).toBe(false)
    expect(isTyped(step({ tagName: 'input', role: 'button' }))).toBe(false)
  })

  it('finds the element by its label when its place in the page changed, and never takes another one', () => {
    document.body.innerHTML = '<main><button>Cancel</button><button id="b">Save</button></main>'
    expect(findRecorded(step({}), all)?.id).toBe('b')
    document.body.innerHTML = '<main><button>Cancel</button></main>'
    expect(findRecorded(step({}), all)).toBeNull()
    document.body.innerHTML = '<main><button name="save">Save (2)</button></main>'
    expect(findRecorded(step({ selector: 'button[name="save"]' }), all)).not.toBeNull()
    expect(findRecorded(step({ selector: 'button[name="save"]' }), () => false)).toBeNull()
    expect(findRecorded(step({ selector: '>>' }), all)).toBeNull()
  })

  it('a live tour of a recording asks its question with the recorded path as the hint', () => {
    const goal = { id: 'add-contact', question: '', createdAt: 0, doneWhen: 'the state says saved', steps: [step({ label: 'Contacts' }), step({})] }
    expect(liveTourOf(goal)).toEqual({ goal: 'add contact', hint: 'Contacts → Save (reached when: the state says saved)' })
  })

  it('the log takes the outcome of a played step from the next one', () => {
    const logs: TourLog[] = []
    const metrics = { modelMs: 0, inputTokens: null, outputTokens: null, cost: null, model: 'recording', inventedTarget: false }
    const ev = (number: number, previous: string | null) => applyEvent(logs, {
      kind: 'tour:step', tourId: 't', number, screenMs: 0, elements: 1, mode: 'recorded', previous, targetLabel: 'x', at: 1,
      step: { target: 'x', text: 'x', waitFor: 'click', done: false, metrics }
    })
    ev(1, null); ev(2, 'skipped')
    expect(logs[0].steps.map(s => s.outcome)).toEqual(['skipped', null])
  })
})
