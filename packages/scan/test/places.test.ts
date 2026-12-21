import { describe, expect, it } from 'vitest'
import { parsePlaces } from '@klavoz/protocol'
import { buildPlaces, placeable, type CrawledPage, type Observation, type SeenControl } from '../src/places.js'
import { routeOf, routePattern } from '../src/routes.js'

const link = (label: string, to: string, tour: string | null = null): SeenControl => ({ tour, role: 'link', label, kind: 'link', to, inNav: true })
const button = (label: string, extra: Partial<SeenControl> = {}): SeenControl => ({ tour: null, role: 'button', label, kind: 'button', ...extra })
const tab = (label: string, tour: string | null = null): SeenControl => ({ tour, role: 'tab', label, kind: 'tab' })
const ref = (c: SeenControl) => ({ tour: c.tour, role: c.role, label: c.label })

/** A small app: a sidebar on every page, a settings page with a Data tab, and a user menu on every page. */
function app() {
  const nav = [link('Home', '/', 'nav-home'), link('Contacts', '/contacts'), link('Settings', '/settings')]
  const menu = button('Account', { hint: '' })
  const pages: CrawledPage[] = [
    { route: '/', heading: 'Home', parent: null, via: [] },
    { route: '/contacts', heading: 'Contacts', parent: '/', via: [ref(nav[1])] },
    { route: '/settings', heading: 'Settings', parent: '/', via: [ref(nav[2])] },
    { route: '/settings/advanced', heading: 'Advanced', parent: '/settings', via: [ref(link('Advanced', '/settings/advanced'))] }
  ]
  const seen: Observation[] = []
  for (const p of pages) {
    for (const c of [...nav, menu]) seen.push({ route: p.route, clicks: [], control: c })
    seen.push({ route: p.route, clicks: [ref(menu)], control: button('Profile') })
  }
  seen.push({ route: '/contacts', clicks: [], control: button('New contact') })
  seen.push({ route: '/contacts', clicks: [], control: { ...link('Ada Lovelace', '/contacts/:id'), inNav: false, inRow: true } })
  seen.push({ route: '/settings', clicks: [], control: tab('General') })
  seen.push({ route: '/settings', clicks: [], control: tab('Data') })
  seen.push({ route: '/settings', clicks: [], control: { ...link('Advanced', '/settings/advanced'), inNav: false } })
  seen.push({ route: '/settings', clicks: [ref(tab('Data'))], control: button('Export data', { tour: 'settings-export' }) })
  seen.push({ route: '/settings/advanced', clicks: [], control: button('Rebuild index') })
  return { pages, seen }
}

describe('placeable', () => {
  it('keeps navigation, tabs and actions, not fields, save buttons, rows or other sites', () => {
    expect(placeable(button('Export'))).toBe(true)
    expect(placeable(tab('Data'))).toBe(true)
    expect(placeable(link('Docs', '/docs'))).toBe(true)
    expect(placeable(link('GitHub', null as unknown as string))).toBe(false)
    expect(placeable(link('Ada', '/contacts/:id'))).toBe(false)
    expect(placeable(button('Save', { submit: true }))).toBe(false)
    expect(placeable(button('Add line', { inForm: true }))).toBe(false)
    expect(placeable({ tour: null, role: 'input:text', label: 'Name', kind: 'field' })).toBe(false)
    expect(placeable({ tour: null, role: 'input:checkbox', label: 'Weekly mail', kind: 'toggle' })).toBe(true)
    expect(placeable({ tour: null, role: 'input:checkbox', label: 'Remember me', kind: 'toggle', inForm: true })).toBe(false)
    expect(placeable(button('Edit', { inRow: true }))).toBe(false)
  })
})

describe('buildPlaces', () => {
  const { places, notes } = buildPlaces(app().pages, app().seen)
  const by = (tour: string) => places.find(p => p.tour === tour)

  it('puts what is on every page first, without a route', () => {
    expect(places.slice(0, 5).map(p => p.tour)).toEqual(['nav-home', 'nav-contacts', 'nav-settings', 'account', 'profile'])
    expect(by('nav-home')).toEqual({ tour: 'nav-home', label: 'Home', does: 'TODO: describe. Opens the Home page' })
    expect(by('nav-contacts')).toMatchObject({ label: 'Contacts', suggested: true })
    expect(by('nav-contacts')!.route).toBeUndefined()
  })

  it('opens a menu item on every page through its global menu', () => {
    expect(by('profile')).toMatchObject({ label: 'Profile', open: ['account'] })
    expect(by('profile')!.route).toBeUndefined()
  })

  it('builds the chain to a page and through its tabs', () => {
    expect(by('contact-new')).toMatchObject({ route: '/contacts', open: ['nav-contacts'], suggested: true })
    expect(by('settings-tab-data')).toMatchObject({ route: '/settings', open: ['nav-settings'] })
    expect(by('settings-export')).toMatchObject({ route: '/settings', open: ['nav-settings', 'settings-tab-data'], does: 'TODO: describe. "Export data" on Settings > Data' })
    expect(by('settings-export')!.suggested).toBeUndefined()
  })

  it('goes on from a page that is not on every page', () => {
    expect(by('settings-advanced')).toMatchObject({ route: '/settings', open: ['nav-settings'] })
    expect(by('settings-advanced-rebuild-index')).toMatchObject({ route: '/settings/advanced', open: ['nav-settings', 'settings-advanced'] })
  })

  it('leaves out list rows, and writes a map the server reads', () => {
    expect(places.some(p => p.label === 'Ada Lovelace')).toBe(false)
    expect(() => parsePlaces({ places })).not.toThrow()
    expect(notes).toEqual([])
  })

  it('says when a page cannot be reached from the start', () => {
    const pages: CrawledPage[] = [
      { route: '/', heading: 'Home', parent: null, via: [] },
      { route: '/contacts/:id', heading: 'Ada', parent: '/', via: [{ tour: null, role: 'link', label: 'Ada', }] }
    ]
    const seen: Observation[] = [
      { route: '/', clicks: [], control: { ...link('Ada', '/contacts/:id'), inRow: true } },
      { route: '/contacts/:id', clicks: [], control: button('Call') }
    ]
    const r = buildPlaces(pages, seen)
    expect(r.places).toEqual([{ tour: 'contacts-call', label: 'Call', route: '/contacts/:id', does: 'TODO: describe. "Call" on Ada', suggested: true }])
    expect(r.notes[0]).toMatch(/^\/contacts\/:id: no way there/)
  })
})

describe('routes', () => {
  it('reads routes as Klavoz does and folds record ids', () => {
    expect(routeOf('http://x/settings/?tab=1')).toBe('/settings')
    expect(routeOf('http://x/#/billing?y=1')).toBe('/#/billing')
    expect(routePattern('/contacts/42/edit')).toBe('/contacts/:id/edit')
    expect(routePattern('/p/3f2504e0-4f89-11d3-9a0c-0305e82c3301')).toBe('/p/:id')
    expect(routePattern('/settings/billing')).toBe('/settings/billing')
  })
})
