import { describe, expect, it } from 'vitest'
import { guessDoes, pageSlug, slug, suggestName, uniqueName } from '../src/names.js'

describe('names', () => {
  it('makes ASCII kebab-case from any label', () => {
    expect(slug('Export data')).toBe('export-data')
    expect(slug('Ödeme Ayarları')).toBe('odeme-ayarlari')
    expect(slug('  Invite   your team members now!  ')).toBe('invite-team-members-now')
    expect(slug('Çıkış İşlemleri')).toBe('cikis-islemleri')
    expect(slug('★')).toBe('')
  })

  it('names a page by the static words of its route', () => {
    expect(pageSlug('/')).toBe('home')
    expect(pageSlug('/settings')).toBe('settings')
    expect(pageSlug('/projects/:id/settings')).toBe('projects-settings')
    expect(pageSlug('/#/billing/invoices')).toBe('billing-invoices')
  })

  it('follows the skill: nav-, <page>-tab-, and the page thing first for actions', () => {
    expect(suggestName('Contacts', 'nav')).toBe('nav-contacts')
    expect(suggestName('Data', 'tab', '/settings')).toBe('settings-tab-data')
    expect(suggestName('New contact', 'action', '/contacts')).toBe('contact-new')
    expect(suggestName('Add category', 'action', '/categories')).toBe('category-add')
    expect(suggestName('Export data', 'action', '/settings')).toBe('settings-export-data')
    expect(suggestName('Help', 'action')).toBe('help')
    expect(suggestName('', 'action', '/x')).toBe('x-control')
  })

  it('never hands out a name twice', () => {
    const taken = new Set(['nav-home'])
    expect(uniqueName('nav-home', taken)).toBe('nav-home-2')
    expect(uniqueName('nav-home', taken)).toBe('nav-home-3')
    expect(uniqueName('other', taken)).toBe('other')
  })

  it('leaves does as a marked guess', () => {
    expect(guessDoes({ label: 'Deals', kind: 'nav', target: 'Deals' })).toBe('TODO: describe. Opens the Deals page')
    expect(guessDoes({ label: 'Export data', kind: 'action', page: 'Settings', via: ['Data'] })).toBe('TODO: describe. "Export data" on Settings > Data')
    expect(guessDoes({ label: 'X', kind: 'action', hint: 'Download a CSV' })).toBe('TODO: check. Download a CSV')
  })
})
