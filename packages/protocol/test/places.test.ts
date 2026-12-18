import { describe, expect, it } from 'vitest'
import { chatInstructions, MAX_PLACES, parsePlaces, placesFor, placesText, tourInstructions } from '../src/index.js'
import type { AppPlace } from '../src/index.js'

const app = { name: 'Acme', description: 'A CRM.' }
const places: AppPlace[] = [
  { tour: 'nav-settings', label: 'Settings' },
  { tour: 'settings-export', label: 'Export data', route: '/settings', open: ['nav-settings'], does: 'Download all contacts', needs: 'admin role' }
]

describe('places', () => {
  it('tells the tour and the chat what exists beyond the screen, and how to open it', () => {
    const line = 'settings-export | Export data | page /settings | open Settings (nav-settings) | Download all contacts | needs: admin role'
    expect(tourInstructions({ app, places })).toContain(line)
    expect(chatInstructions({ app, places })).toContain(line)
    expect(placesText({ app })).toBe('')
    expect(chatInstructions({ app })).not.toContain("the app's map")
  })

  it('cuts a big map to what fits the goal, and keeps the way there', () => {
    const many: AppPlace[] = [...Array.from({ length: 400 }, (_, i) => ({ tour: `t${i}`, label: `Thing ${i}` })),
      { tour: 'menu-more', label: 'More' }, { tour: 'invoice-export', label: 'Export invoices', open: ['menu-more'] }]
    const kept = placesFor(many, 'How do I export my invoices?').map(p => p.tour)
    expect(kept[0]).toBe('invoice-export')
    expect(kept).toContain('menu-more')
    expect(kept.length).toBeLessThanOrEqual(MAX_PLACES + 1)
  })

  it('reads a map file and says what is wrong with one', () => {
    expect(parsePlaces({ places })).toEqual(places)
    expect(parsePlaces(places)).toEqual(places)
    expect(() => parsePlaces({})).toThrow('list of places')
    expect(() => parsePlaces([{ tour: 'a' }])).toThrow('place 1 (a) has no "label"')
    expect(() => parsePlaces([null])).toThrow('place 1 is not an object')
    expect(() => parsePlaces([places[0], places[0]])).toThrow('twice')
    expect(() => parsePlaces([{ tour: 'a', label: 'A', open: 'b' }])).toThrow('"open"')
  })
})
