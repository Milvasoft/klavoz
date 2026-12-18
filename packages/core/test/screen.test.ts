// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { readScreen } from '../src/index.js'

afterEach(() => { document.body.innerHTML = ''; document.title = '' })

describe('readScreen', () => {
  it('tagged mode lists only data-tour elements, with their tour names', () => {
    document.body.innerHTML = `
      <nav><a href="/contacts" data-tour="nav-contacts">Contacts</a><a href="/deals">Deals</a></nav>
      <main><h1>Dashboard</h1><button data-tour="new-contact">New contact</button><button>Export</button></main>`
    const { screen, mode, map } = readScreen('tagged')
    expect(mode).toBe('tagged')
    expect(screen.elements.map(e => e.tour)).toEqual(['nav-contacts', 'new-contact'])
    expect(screen.elements[1]).toMatchObject({ id: 'e2', role: 'button', label: 'New contact' })
    expect(map.get('e2')?.textContent).toBe('New contact')
    expect(screen.state).toContain('headings: Dashboard')
  })

  it('untagged mode lists every control of main and the nav links, without tour names', () => {
    document.body.innerHTML = `
      <header><button>Profile</button></header>
      <nav><a href="/contacts">Contacts</a></nav>
      <main><button data-tour="new-contact">New contact</button><button>Export</button><input placeholder="Search"></main>`
    const { screen, mode } = readScreen('untagged')
    expect(mode).toBe('untagged')
    expect(screen.elements.map(e => e.label)).toEqual(['Contacts', 'New contact', 'Export', 'Search (empty)'])
    expect(screen.elements.every(e => e.tour === null)).toBe(true)
  })

  it('auto picks tagged when the page has data-tour marks, untagged otherwise', () => {
    document.body.innerHTML = '<main><button>Export</button></main>'
    expect(readScreen('auto').mode).toBe('untagged')
    document.body.innerHTML = '<main><button data-tour="x">Export</button></main>'
    expect(readScreen('auto').mode).toBe('tagged')
  })

  it('a blocking dialog lists only its own controls and is reported in the state', () => {
    document.body.innerHTML = `
      <main><button data-tour="save">Save</button><button>Cancel</button></main>
      <div role="dialog" aria-modal="true" aria-label="Discard changes?">
        <p>Your edits will be lost.</p><button>Keep editing</button><button>Discard</button>
      </div>`
    for (const mode of ['tagged', 'untagged'] as const) {
      const { screen } = readScreen(mode)
      expect(screen.elements.map(e => e.label)).toEqual(['Keep editing', 'Discard'])
      expect(screen.state).toContain('BLOCKING dialog in front: Discard changes? - Your edits will be lost.')
    }
  })

  it('says filled or empty and never sends a field value', () => {
    document.body.innerHTML = `
      <main>
        <label for="mail">E-mail</label><input id="mail" data-tour="mail" value="secret.person@example.com">
        <textarea data-tour="note" placeholder="Note">my private note</textarea>
        <input data-tour="name" placeholder="Name">
        <select data-tour="kind"><option value="">Pick</option><option value="vip" selected>VIP customer</option></select>
        <label><input type="checkbox" data-tour="agree" checked> I agree</label>
      </main>`
    const { screen } = readScreen('tagged')
    const json = JSON.stringify(screen)
    expect(json).not.toContain('secret.person')
    expect(json).not.toContain('my private note')
    expect(json).not.toContain('VIP customer')
    expect(screen.elements.map(e => e.label)).toEqual([
      'E-mail (filled)', 'Note (filled)', 'Name (empty)', '(filled)', 'I agree (checked)'
    ])
  })

  it('masks e-mails, numbers, ids and tokens in labels, title and state', () => {
    document.title = 'Contact john@acme.io'
    document.body.innerHTML = `
      <main>
        <h1>Invoice 4111 1111 1111 1111</h1>
        <button data-tour="a">Mail john.doe@acme.io</button>
        <button data-tour="b">Open 123e4567-e89b-12d3-a456-426614174000</button>
        <button data-tour="c">Key sk_live_abcdefghijklmnopqrstuvwxyzABCDEFGH</button>
        <span data-tour-state="phone">+90 532 123 45 67</span>
      </main>`
    const { screen } = readScreen('tagged')
    expect(screen.title).toBe('Contact [email]')
    expect(screen.elements.map(e => e.label)).toEqual(['Mail [email]', 'Open [id]', 'Key [token]'])
    expect(screen.state).toContain('phone: [number]')
    expect(screen.state).toContain('Invoice [number]')
  })

  it('lists the controls of a data-tour-scope with scope.field names', () => {
    document.body.innerHTML = `
      <main>
        <form data-tour-scope="contact-form"><input placeholder="First name"><input placeholder="Last name"><button>Save</button></form>
        <button>Outside</button>
      </main>`
    const { screen } = readScreen('tagged')
    expect(screen.elements.map(e => [e.label, e.tour])).toEqual([
      ['First name (empty)', 'contact-form.field'],
      ['Last name (empty)', 'contact-form.field'],
      ['Save', 'contact-form.field']
    ])
  })

  it('skips its own UI, the ignore selector, hidden and disabled elements; adds requirements and state marks', () => {
    document.body.innerHTML = `
      <main>
        <button data-tour="ok">Ok</button>
        <button data-tour="off" disabled>Disabled</button>
        <button data-tour="hidden" style="display:none">Hidden</button>
        <div hidden><button data-tour="inhidden">In hidden</button></div>
        <div class="vendor-widget"><button data-tour="vendor">Vendor</button></div>
        <div data-klavoz-ui><button data-tour="own">Own</button></div>
        <span data-tour-state="contact-saved"></span>
      </main>`
    const { screen } = readScreen('tagged', { ignore: '.vendor-widget', requirements: ['Enter a name', 'mail me at a@b.co'] })
    expect(screen.elements.map(e => e.tour)).toEqual(['ok'])
    expect(screen.unmet).toEqual(['Enter a name', 'mail me at [email]'])
    expect(screen.state).toContain('contact-saved')
  })

  it('accepts an injected visibility check', () => {
    document.body.innerHTML = '<main><button data-tour="a">A</button><button data-tour="b">B</button></main>'
    const { screen } = readScreen('tagged', { isVisible: el => el.textContent !== 'B' })
    expect(screen.elements.map(e => e.label)).toEqual(['A'])
  })
})

describe('wrapping labels', () => {
  it('never reads a select\'s options or a textarea\'s text through its label', () => {
    document.body.innerHTML = '<main><label>Contact<select data-tour="c"><option value="">Choose</option><option value="1">Ada Lovelace</option></select></label><label>Notes<textarea data-tour="n">secret note</textarea></label></main>'
    const json = JSON.stringify(readScreen('tagged').screen)
    expect(json).toContain('Contact')
    expect(json).not.toContain('Ada')
    expect(json).not.toContain('secret')
  })
})

describe('placeholders', () => {
  it('are named as placeholders, and only while the field is empty', () => {
    document.body.innerHTML = '<main><label>Amount<input type="number" placeholder="0"></label></main>'
    const label = () => readScreen('untagged').screen.elements[0].label
    expect(label()).toBe('Amount (empty, placeholder "0")')
    document.querySelector('input')!.value = '5000'
    expect(label()).toBe('Amount (filled)')
  })
})
