import { describe, expect, it } from 'vitest'
import { maskPersonal, matchGoals, parseStep, tourInput, tourInstructions, TOUR_MARKER } from '../src/index.js'

const ids = new Set(['e1', 'e2'])

describe('parseStep', () => {
  it('reads a step', () => {
    expect(parseStep('{"target":"e1","text":"Click Contacts","waitFor":"route","done":false}', ids))
      .toEqual({ target: 'e1', text: 'Click Contacts', waitFor: 'route', done: false, inventedTarget: false })
  })
  it('drops an invented target and waits for nothing', () => {
    const s = parseStep('Sure! {"target":"e9","text":"Go","waitFor":"click"}', ids)
    expect(s).toMatchObject({ target: null, waitFor: 'none', inventedTarget: true })
  })
  it('defaults waitFor to click', () => {
    expect(parseStep('{"target":"e2","text":"x","waitFor":"dance"}', ids)?.waitFor).toBe('click')
  })
  it('clears the target when done', () => {
    expect(parseStep('{"target":"e2","text":"All set","done":true}', ids)).toMatchObject({ target: null, done: true })
  })
  it('rejects unusable answers', () => {
    expect(parseStep('', ids)).toBeNull()
    expect(parseStep('no json', ids)).toBeNull()
    expect(parseStep('{"target":"e1"}', ids)).toBeNull()
    expect(parseStep('{bad json}', ids)).toBeNull()
  })
})

describe('prompt', () => {
  it('builds the instructions with the app', () => {
    const s = tourInstructions({ app: { name: 'Acme', description: 'A CRM.' } })
    expect(s.startsWith(TOUR_MARKER)).toBe(true)
    expect(s).toContain('<app name="Acme">')
  })
  it('builds the input', () => {
    const text = tourInput({
      tourId: 't', goal: 'add a contact', mode: 'tagged', steps: [{ target: 'Contacts', text: 'Open contacts', outcome: 'done' }],
      screen: { route: '/c', title: 'Acme', state: 'headings: Contacts', unmet: ['Name is required'], elements: [{ id: 'e1', role: 'button', label: 'New', tour: 'contact-new' }, { id: 'e1', role: 'x', label: 'dup' }] },
      userData: { teams: ['Sales'] }
    }, { app: { name: 'Acme', description: '' }, goals: [{ id: 'c', match: ['contact'], hint: 'Contacts, then New' }] })
    expect(text).toContain('e1 | button | New | tour=contact-new')
    expect(text).not.toContain('dup')
    expect(text).toContain('- Name is required')
    expect(text).toContain('1. Open contacts [target: Contacts; user: done]')
    expect(text).toContain('teams: Sales')
    expect(text).toContain('Contacts, then New')
  })
  it('matches goals by word', () => {
    const goals = [{ id: 'a', match: ['invoice'], hint: 'a' }, { id: 'b', match: ['contact'], hint: 'b' }]
    expect(matchGoals('How do I add a Contact?', goals).map(g => g.id)).toEqual(['b'])
  })
})

describe('maskPersonal', () => {
  it('masks personal data', () => {
    expect(maskPersonal('mail a@b.com call +90 555 123 45 67')).toBe('mail [email] call [number]')
    expect(maskPersonal('key sk_live_1234567890123456789012345678abcd')).toBe('key [token]')
  })
})

describe('answers that are not clean JSON', () => {
  const ids = new Set(['e7'])
  it('reads the step after a sentence with braces, and with bare quotes in the text', () => {
    expect(parseStep('Use `{"lastId": 10}`. {"target":"e7","text":"Write \\"a\\".","waitFor":"input","done":false}', ids)).toMatchObject({ target: 'e7', text: 'Write "a".', waitFor: 'input' })
    expect(parseStep('{"target":"e7","text":"Takvimi "Create Calendar" ile kaydedin.","waitFor":"click","done":false}', ids)).toMatchObject({ target: 'e7', text: 'Takvimi "Create Calendar" ile kaydedin.', done: false })
    expect(parseStep('{"target":null,"text":"Say "hi".","waitFor":"none","done":true}', ids)).toMatchObject({ target: null, done: true })
    expect(parseStep('no {json} here', ids)).toBeNull()
  })
  it('takes the last step of a model that corrects itself', () => {
    const wrong = '{"target":"e1","text":"Choose the city.","waitFor":"click","done":false}'
    const both = new Set(['e1', 'e7'])
    expect(parseStep(`${wrong} Hmm, the target is e7: {"target":"e7","text":"Tap "City".","waitFor":"click","done":false}`, both)).toMatchObject({ target: 'e7', text: 'Tap "City".' })
    expect(parseStep(`${wrong} Corrected: {"target":"e7","text":"Tap it.","waitFor":"click","done":false}`, both)).toMatchObject({ target: 'e7', text: 'Tap it.' })
    // The correction was cut off: nothing to show, so the server asks again.
    expect(parseStep(`${wrong} Corrected: {"target":"e7","text":"Tap`, both)).toBeNull()
  })
})
