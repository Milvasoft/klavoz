import { beforeEach, describe, expect, it } from 'vitest'
import { buildSelector, controlFor, cssEscape, isStableId, labelFor, roleFor } from '../src/lib/selector.js'

function mount(html: string): void {
  document.body.innerHTML = html
}
const q = (s: string) => document.querySelector(s) as Element

describe('buildSelector', () => {
  beforeEach(() => mount(''))

  it('uses a stable id', () => {
    mount('<div><button id="save-btn">Save</button></div>')
    expect(buildSelector(q('button'))).toBe('#save-btn')
  })

  it('skips generated ids', () => {
    expect(isStableId(':r1:')).toBe(false)
    expect(isStableId('ember1234')).toBe(false)
    expect(isStableId('radix-abc')).toBe(false)
    expect(isStableId('item-48213')).toBe(false)
    expect(isStableId('a1b2c3d4e5')).toBe(false)
    expect(isStableId('contact-form')).toBe(true)
    mount('<form><button id=":r4:" data-testid="submit">Send</button><button>Other</button></form>')
    expect(buildSelector(q('[data-testid]'))).toBe('button[data-testid="submit"]')
  })

  it('prefers data-testid, then name, then aria-label', () => {
    mount(`
      <input name="email" />
      <input name="email2" />
      <button aria-label="Close dialog"></button>
      <button aria-label="Open"></button>`)
    expect(buildSelector(q('[name=email]'))).toBe('input[name="email"]')
    expect(buildSelector(q('[aria-label="Close dialog"]'))).toBe('button[aria-label="Close dialog"]')
  })

  it('falls back to a short unique nth-of-type path anchored on a stable id', () => {
    mount(`
      <nav id="sidebar"><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a></nav>
      <main><a href="/x">X</a><a href="/y">Y</a></main>`)
    const b = q('#sidebar a[href="/b"]')
    const s = buildSelector(b)
    expect(s).toBe('#sidebar > a:nth-of-type(2)')
    expect(document.querySelectorAll(s)).toHaveLength(1)
    expect(document.querySelector(s)).toBe(b)
  })

  it('is unique for every element of a repeated list', () => {
    mount(`<ul>${Array.from({ length: 5 }, (_, i) => `<li><span>Row</span><button>Edit</button></li>`).join('')}</ul>
      <ul><li><button>Edit</button></li></ul>`)
    const buttons = Array.from(document.querySelectorAll('button'))
    const selectors = buttons.map(buildSelector)
    expect(new Set(selectors).size).toBe(buttons.length)
    selectors.forEach((s, i) => {
      expect(document.querySelectorAll(s)).toHaveLength(1)
      expect(document.querySelector(s)).toBe(buttons[i])
    })
  })

  it('is stable: unrelated changes elsewhere keep the selector matching the same element', () => {
    mount('<header><button>Menu</button></header><section id="contacts"><button>New contact</button></section>')
    const target = q('#contacts button')
    const s = buildSelector(target)
    document.querySelector('header')!.insertAdjacentHTML('beforeend', '<button>Extra</button><span>x</span>')
    document.body.insertAdjacentHTML('afterbegin', '<div class="banner">Hi</div>')
    expect(document.querySelector(s)).toBe(target)
    expect(buildSelector(target)).toBe(s)
  })

  it('escapes odd ids and attribute values', () => {
    mount('<button id="a.b">x</button><button data-testid=\'say "hi"\'>y</button>')
    expect(document.querySelector(buildSelector(q('button')))).toBe(q('button'))
    const second = document.querySelectorAll('button')[1]
    expect(document.querySelector(buildSelector(second))).toBe(second)
    expect(cssEscape('1a')).toBe('\\31 a')
  })
})

describe('controlFor / labelFor / roleFor', () => {
  it('a click on an icon picks the button', () => {
    mount('<button id="b"><svg><title>plus</title></svg><span>New contact</span></button>')
    expect(controlFor(q('span'))).toBe(q('#b'))
  })

  it('labels: aria-label, label[for], wrapping label, placeholder, text', () => {
    mount(`
      <button aria-label="Close">×</button>
      <label for="n">Full name</label><input id="n" value="Ada Lovelace" />
      <label>E-mail <input id="e" type="email" value="ada@example.com" /></label>
      <input id="p" placeholder="Search contacts" />
      <a href="/c">  Contacts
        </a>`)
    expect(labelFor(q('button'))).toBe('Close')
    expect(labelFor(q('#n'))).toBe('Full name')
    expect(labelFor(q('#e'))).toBe('E-mail')
    expect(labelFor(q('#p'))).toBe('Search contacts')
    expect(labelFor(q('a'))).toBe('Contacts')
  })

  it('never uses a field value as the label', () => {
    mount('<input id="x" value="secret-value" />')
    expect(labelFor(q('#x'))).not.toContain('secret')
  })

  it('roles', () => {
    mount('<a href="#">a</a><button>b</button><input type="checkbox" /><select></select><div role="tab">t</div>')
    expect(roleFor(q('a'))).toBe('link')
    expect(roleFor(q('button'))).toBe('button')
    expect(roleFor(q('input'))).toBe('input:checkbox')
    expect(roleFor(q('select'))).toBe('combobox')
    expect(roleFor(q('[role=tab]'))).toBe('tab')
  })
})

describe('buildSelector and extension tags', () => {
  it('uses an app data-tour but never one the extension set', () => {
    mount('<button data-tour="app-save">Save</button><button data-tour="contact-new" data-klavoz-ext-tag="contact-new">New</button><button>Other</button>')
    const [own, ext] = Array.from(document.querySelectorAll('button'))
    expect(buildSelector(own)).toBe('button[data-tour="app-save"]')
    expect(buildSelector(ext)).not.toContain('data-tour')
    expect(document.querySelector(buildSelector(ext))).toBe(ext)
  })
})
