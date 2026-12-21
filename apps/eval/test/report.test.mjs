import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdown, summarize, verdict } from '../src/report.mjs'
import { plausibleValue } from '../src/user.mjs'

const result = (over = {}) => ({
  id: 'a', goal: 'Add a contact', mode: 'tagged', start: '/', reached: true, outcome: 'goal', steps: 4, modelMs: 4000,
  inputTokens: 1000, outputTokens: 100, cost: 0.00015, error: null, harnessError: null,
  trace: [{ modelMs: 900, action: 'click Contacts' }, { modelMs: 1100 }], ...over
})

test('summarize counts goals, modes, tokens and cost', () => {
  const s = summarize([result(), result({ id: 'b', mode: 'untagged', reached: false, outcome: 'max-steps', cost: null })], { model: 'm' })
  assert.equal(s.goals, 2)
  assert.equal(s.reached, 1)
  assert.equal(s.successRate, 0.5)
  assert.deepEqual(s.byMode, { tagged: { goals: 1, reached: 1 }, untagged: { goals: 1, reached: 0 } })
  assert.equal(s.inputTokens, 2000)
  assert.equal(s.cost, 0.00015)
  assert.equal(s.medianStepMs, 1000)
  assert.equal(s.avgStepsWhenReached, 4)
})

test('markdown has a row per goal and escapes pipes', () => {
  const md = markdown(summarize([result({ goal: 'a | b' })], { model: 'm' }), [result({ goal: 'a | b' })])
  assert.match(md, /1\/1 goals reached \(100%\)/)
  assert.match(md, /a \\\| b/)
})

test('verdict: threshold, harness errors and the smoke checks', () => {
  const ok = [result()]
  assert.equal(verdict(summarize(ok), ok, { minSuccess: 1 }), null)
  const failed = [result({ reached: false })]
  assert.match(verdict(summarize(failed), failed, { minSuccess: 0.5 }), /under 50%/)
  const broken = [result({ harnessError: 'no Chrome', steps: 0 })]
  assert.match(verdict(summarize(broken), broken), /harness/)
  const silent = [result({ steps: 0, trace: [] })]
  assert.match(verdict(summarize(silent), silent, { smoke: true }), /no tour step/)
})

test('plausible values follow the field', () => {
  assert.equal(plausibleValue({ type: 'email', tour: '', placeholder: '', label: '', field: '' }), 'grace.hopper@example.com')
  assert.equal(plausibleValue({ type: 'number', tour: 'deal-amount', placeholder: '0', label: '', field: 'Amount' }), '2500')
  assert.equal(plausibleValue({ type: '', tour: '', placeholder: 'Full name', label: 'Full name', field: 'Name' }), 'Grace Hopper')
  assert.equal(plausibleValue({ type: '', tour: '', placeholder: 'What is being sold', label: '', field: 'Title' }), 'Compiler licence')
})
