import { describe, expect, it } from 'vitest'
import { buildGoalHint, configSnippet, exportJson, hintFromSteps, matchWords, suggestGoalId, tagsSnippet } from '../src/lib/goals.js'
import { isValidTagName, slugify, suggestTagName } from '../src/lib/slug.js'
import type { GoalRecording, RecordedStep, TagRecord } from '../src/shared/types.js'

const step = (label: string, route = '/'): RecordedStep => ({ selector: `[x="${label}"]`, label, role: 'button', tagName: 'button', route })

describe('tag name suggestion', () => {
  it('slugs the label', () => {
    expect(suggestTagName('New contact')).toBe('new-contact')
    expect(suggestTagName('  Save & close!  ')).toBe('save-close')
    expect(suggestTagName('Kişi Ekle')).toBe('kisi-ekle')
    expect(suggestTagName('Çıkış yap')).toBe('cikis-yap')
    expect(suggestTagName('Café résumé')).toBe('cafe-resume')
  })

  it('keeps names short', () => {
    expect(slugify('Create a brand new contact for this account today')).toBe('create-a-brand-new')
  })

  it('does not reuse a name taken on the site', () => {
    expect(suggestTagName('Save', ['save'])).toBe('save-2')
    expect(suggestTagName('Save', ['save', 'save-2'])).toBe('save-3')
  })

  it('falls back when the label has no letters', () => {
    expect(suggestTagName('×', [], 'button')).toBe('button')
    expect(suggestTagName('', [], 'input:text')).toBe('input-text')
  })

  it('validates names', () => {
    expect(isValidTagName('contact-new')).toBe(true)
    expect(isValidTagName('Contact')).toBe(false)
    expect(isValidTagName('1-a')).toBe(false)
    expect(isValidTagName('a b')).toBe(false)
  })
})

describe('goal hints', () => {
  it('match words come from the sample question, without stopwords', () => {
    expect(matchWords('How do I add a new contact?')).toEqual(['contact'])
    expect(matchWords('Where can I export invoices to PDF?')).toEqual(['export', 'invoices', 'pdf'])
    expect(matchWords('Nasıl yeni kişi eklerim?')).toEqual(['kişi'])
    expect(matchWords('İş akışı nasıl oluştururum')).toEqual(['iş', 'akışı'].filter(w => w.length >= 3))
  })

  it('the hint joins step labels with arrows and collapses repeats', () => {
    expect(hintFromSteps([step('Contacts'), step('New contact'), step('Name'), step('Name'), step('Save')]))
      .toBe('Contacts → New contact → Name → Save')
    expect(hintFromSteps([])).toBe('')
  })

  it('builds a GoalHint', () => {
    const rec: GoalRecording = {
      id: 'create-contact',
      question: 'How do I add a contact?',
      steps: [step('Contacts', '/'), step('New contact', '/contacts'), step('Name', '/contacts/new'), step('Save', '/contacts/new')],
      doneWhen: 'the state says contact-saved',
      createdAt: 0
    }
    expect(buildGoalHint(rec)).toEqual({
      id: 'create-contact',
      match: ['contact'],
      hint: 'Contacts → New contact → Name → Save',
      doneWhen: 'the state says contact-saved'
    })
  })

  it('an edited hint wins; no doneWhen key when empty; id words when the question has none', () => {
    const g = buildGoalHint({ id: 'create-deal', question: 'how do I', steps: [step('Deals')], hint: 'Deals, then New deal.', doneWhen: ' ' })
    expect(g).toEqual({ id: 'create-deal', match: ['create', 'deal'], hint: 'Deals, then New deal.' })
    expect('doneWhen' in g).toBe(false)
  })

  it('suggests a goal id', () => {
    expect(suggestGoalId('How do I add a contact?')).toBe('contact')
    expect(suggestGoalId('Where do I export invoices?')).toBe('export-invoices')
  })

  it('exports a klavoz.config.json knowledge.goals snippet', () => {
    const json = configSnippet([{ id: 'create-contact', question: 'add contact', steps: [step('Contacts'), step('Save')], createdAt: 0 }])
    expect(JSON.parse(json)).toEqual({
      knowledge: { goals: [{ id: 'create-contact', match: ['contact'], hint: 'Contacts → Save' }] }
    })
  })

  it('exports an HTML tags snippet for developers', () => {
    const tags: TagRecord[] = [
      { name: 'contact-new', selector: '#app > header > button:nth-of-type(2)', label: 'New contact', role: 'button', tagName: 'button', createdAt: 0 },
      { name: 'contact-name', selector: 'input[name="name"]', label: 'Name', role: 'input:text', tagName: 'input', createdAt: 0 },
      { name: 'odd', selector: 'a[aria-label="x--y"]', label: '<b>&', role: 'link', tagName: 'a', createdAt: 0 }
    ]
    expect(tagsSnippet(tags).split('\n')).toEqual([
      '<button data-tour="contact-new">New contact</button>  <!-- now: #app > header > button:nth-of-type(2) -->',
      '<input data-tour="contact-name" />  <!-- now: input[name="name"] -->',
      '<a data-tour="odd">&lt;b&gt;&amp;</a>  <!-- now: a[aria-label="x- -y"] -->'
    ])
    expect(tagsSnippet([])).toBe('')
  })

  it('exports one JSON file with goals, tags and recordings', () => {
    const data = JSON.parse(exportJson('https://app.acme.com', [], [{ id: 'g', question: 'export invoices', steps: [step('Invoices')], createdAt: 1 }]))
    expect(data.origin).toBe('https://app.acme.com')
    expect(data.knowledge.goals[0]).toEqual({ id: 'g', match: ['export', 'invoices'], hint: 'Invoices' })
    expect(data.recordings).toHaveLength(1)
    expect(data.tags).toEqual([])
  })
})
