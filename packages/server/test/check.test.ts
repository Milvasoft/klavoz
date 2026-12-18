import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parsePlaces } from '@klavoz/protocol'
import { checkPlaces, readCode } from '../src/check.js'

const file = (text: string) => [{ path: 'a.tsx', text }]

describe('check', () => {
  it('finds map entries the code does not back', () => {
    const r = checkPlaces([
      { tour: 'gone', label: 'Gone', route: '/', does: 'x' },
      { tour: 'here', label: 'Here', open: ['nowhere'], does: 'x' }
    ], file('<a data-tour="here" />'))
    expect(r.errors).toEqual(['gone: in the map, but no such tag in the code', 'here: opens through "nowhere", which is not in the map'])
  })

  it('reads tags in every way of writing them, and through a prop', () => {
    const code = `<a data-tour="a" />\n<a data-tour='b' />\n<a data-tour={'c'} />\n<a :data-tour="'d'" />\n<a data-tour={"e"} /><Link tour="f" />`
    const places = ['a', 'b', 'c', 'd', 'e', 'f'].map(tour => ({ tour, label: tour, route: '/', does: 'x' }))
    expect(checkPlaces(places, file(code))).toEqual({ errors: [], warnings: [], tags: 5 })
  })

  it('warns about tags outside the map and names made at run time', () => {
    const r = checkPlaces([], file('<a data-tour="new" />\n<a data-tour={`row-${id}`} />\n<a :data-tour="name" /><a data-tour={tour} />'))
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([
      "a.tsx:2: this tag's name is made at run time; give the control one fixed name",
      'a.tsx:1: tag "new" is not in the map'
    ])
  })

  it('leaves form fields and submit buttons out, but not what opens the form', () => {
    const r = checkPlaces([], file('<form><input data-tour="name" /><button type="submit" data-tour="save">Save</button><button data-tour="more">More</button></form>'))
    expect(r.warnings).toEqual(['a.tsx:1: tag "more" is not in the map'])
  })

  it("the demo's map matches its code", () => {
    const demo = fileURLToPath(new URL('../../../apps/demo/', import.meta.url))
    const r = checkPlaces(parsePlaces(JSON.parse(readFileSync(demo + 'klavoz.map.json', 'utf8'))), readCode(demo + 'src'))
    expect(r).toMatchObject({ errors: [], warnings: [] })
  })
})
