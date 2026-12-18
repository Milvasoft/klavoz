// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import '../src/sidepanel/select.js'
import type { KlzSelect } from '../src/sidepanel/select.js'

let select: KlzSelect
let changes: string[]
const button = () => select.querySelector('button')!
const list = () => select.querySelector('ul')!
const press = (key: string) => button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

beforeEach(() => {
  document.body.innerHTML = '<span id="name">Mode</span><klz-select id="mode" label-id="name"></klz-select>'
  select = document.querySelector('klz-select') as KlzSelect
  select.setOptions([{ value: 'auto', label: 'Auto' }, { value: 'tagged', label: 'Tagged', note: 'Only tags' }, { value: 'untagged', label: 'Untagged' }])
  changes = []
  select.addEventListener('change', () => changes.push(select.value))
})

describe('klz-select', () => {
  it('starts on the first option and is named by its label', () => {
    expect(select.value).toBe('auto')
    expect(button().textContent).toBe('Auto')
    expect(button().getAttribute('aria-labelledby')).toMatch(/^name /)
  })
  it('chooses with a click and says so once', () => {
    button().click()
    expect(list().hidden).toBe(false)
    expect(button().getAttribute('aria-expanded')).toBe('true')
    ;(list().children[1].firstChild as HTMLElement).click()
    expect(list().hidden).toBe(true)
    expect(changes).toEqual(['tagged'])
    expect(button().textContent).toBe('Tagged')
  })
  it('works from the keyboard: arrows, typing, Enter and Escape', () => {
    press('ArrowDown'); press('ArrowDown'); press('Enter')
    expect(select.value).toBe('tagged')
    press('Enter'); press('u'); press('Enter')
    expect(select.value).toBe('untagged')
    press(' '); press('Home'); press('Escape')
    expect(select.value).toBe('untagged')
    expect(changes).toEqual(['tagged', 'untagged'])
  })
  it('setting the value says nothing, and an unknown one falls back to the first', () => {
    select.value = 'tagged'
    expect(select.value).toBe('tagged')
    select.setOptions([{ value: '', label: 'Server default' }])
    expect(select.value).toBe('')
    expect(changes).toEqual([])
  })
})
