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

  it('auto also lists what has no tag, so a page whose menu alone is tagged is not empty', () => {
    document.body.innerHTML = '<nav><a href="/s" data-tour="nav.settings">Settings</a></nav><main><button>Export data</button></main>'
    expect(readScreen('auto').screen.elements.map(e => [e.label, e.tour])).toEqual([['Settings', 'nav.settings'], ['Export data', null]])
    expect(readScreen('tagged').screen.elements.map(e => e.label)).toEqual(['Settings'])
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

describe('labels beside a field', () => {
  it('name it when the app did not tie them together, and never name another field', () => {
    document.body.innerHTML = `<main>
      <div><label>User name</label><div><input type="text"></div></div>
      <div><label>Dates</label><input type="text"><input type="text"></div></main>`
    expect(readScreen('untagged').screen.elements.map(e => e.label)).toEqual(['User name (empty)', '(empty)', '(empty)'])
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

describe('what apps leave unmarked', () => {
  const box = (el: Element, left: number, top: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => null }) as DOMRect
  }
  const originalFromPoint = document.elementsFromPoint
  afterEach(() => {
    document.elementsFromPoint = originalFromPoint
    delete (document.body as Partial<HTMLElement>).getBoundingClientRect
  })
  const labels = (read: ReturnType<typeof readScreen>) => read.screen.elements.map(e => e.label)

  it('a shade over the window makes its content the dialog, with or without it inside', () => {
    for (const html of [
      '<div class="over" id="shade"><div id="box"><h3>Warning</h3><p>Save first.</p><button>OK</button></div></div>',
      '<div class="over" id="shade"></div><div id="box" style="position:fixed"><h3>Warning</h3><p>Save first.</p><button>OK</button></div>'
    ]) {
      document.body.innerHTML = `<main><button>Behind</button></main>${html}`
      const shade = document.getElementById('shade') as HTMLElement
      const inner = document.getElementById('box') as HTMLElement
      shade.style.cssText = 'position:fixed;background-color:rgba(0, 0, 0, 0.5)'
      box(shade, 0, 0, window.innerWidth, window.innerHeight)
      document.elementsFromPoint = (_x: number, y: number) => (y === 4 || y === window.innerHeight - 4 ? [shade] : [inner, shade])
      const read = readScreen('untagged', { isVisible: () => true })
      expect(labels(read)).toEqual(['OK'])
      expect(read.screen.state).toContain('BLOCKING dialog in front: Warning - Save first.')
      // A layer that shades nothing is part of the page, not a dialog.
      shade.style.backgroundColor = 'rgba(0, 0, 0, 0)'
      expect(readScreen('untagged', { isVisible: () => true }).screen.state).not.toContain('BLOCKING')
    }
  })

  it('a closed dialog that stays in the page blocks nothing', () => {
    const page = (attrs: string) => {
      document.body.innerHTML = `<main><button>New user</button></main><div id="layer" ${attrs}><div id="drawer" role="dialog" aria-modal="true"><button>Close</button></div></div>`
      box(document.body, 0, 0, 1000, 800)
      document.querySelectorAll('button').forEach(b => box(b, 20, 20, 80, 30))
      box(document.getElementById('drawer')!, 400, 0, 600, 800)
    }
    for (const attrs of ['aria-hidden="true"', 'inert']) {
      page(attrs)
      const read = readScreen('untagged')
      expect(labels(read)).toEqual(['New user'])
      expect(read.screen.state).not.toContain('BLOCKING')
    }
    // Not marked as closed, but moved out at the right edge of the page (the window is wider by its scrollbar).
    page('')
    const edge = document.documentElement.clientWidth || window.innerWidth
    box(document.getElementById('drawer')!, edge, 0, 600, 800)
    expect(readScreen('untagged').screen.state).not.toContain('BLOCKING')
    box(document.getElementById('drawer')!, edge - 600, 0, 600, 800)
    expect(readScreen('untagged').screen.state).toContain('BLOCKING')
  })

  it('lists an open popup drawn outside the content area first, also over a dialog', () => {
    document.body.innerHTML = `<main><button>Date</button><div role="dialog" aria-modal="true"><button>Save</button></div></main>
      <div style="position:fixed"><button>14</button></div><footer><a href="/terms">Terms</a></footer>`
    expect(labels(readScreen('untagged', { isVisible: () => true }))).toEqual(['14', 'Save'])
    document.querySelector('[role=dialog]')?.remove()
    expect(labels(readScreen('untagged', { isVisible: () => true }))).toEqual(['14', 'Date'])
  })

  it('reads form errors and passing messages, and leaves icon names out', () => {
    document.body.innerHTML = `<main>
      <button><span class="icon material-symbols-outlined">add</span>Add Key</button>
      <div class="field has-error"><input aria-label="Value" aria-invalid="true" value="x"><div class="form-error"><span class="material-symbols-outlined">error</span>Not valid JSON.</div></div></main>
      <div class="toast toast-error"><div>Name is required</div></div>`
    const read = readScreen('untagged', { isVisible: () => true })
    expect(labels(read)).toEqual(['Add Key', 'Value (filled, invalid)'])
    expect(read.screen.state).toContain('messages: Not valid JSON. / Name is required')
  })

  it('says which toggles are on, and leaves out what another layer covers', () => {
    document.body.innerHTML = `<main><button aria-pressed="true">Sat</button><button aria-pressed="false">Sun</button><button class="day is-selected">Mon</button>
      <section><input aria-label="Name"></section><div id="editor"></div></main>`
    const name = document.querySelector('input') as Element
    const editor = document.getElementById('editor') as Element
    box(name, 10, 10, 100, 20)
    document.elementsFromPoint = (_x: number, y: number) => (y === 20 ? [editor, name] : [])
    expect(labels(readScreen('untagged', { isVisible: () => true }))).toEqual(['Sat (selected)', 'Sun (not selected)', 'Mon (selected)'])
    // Scrolled out of its box: the tour scrolls to it, so it stays.
    const scroller = document.querySelector('section') as HTMLElement
    scroller.style.overflow = 'auto'
    box(scroller, 0, 100, 200, 50)
    expect(labels(readScreen('untagged', { isVisible: () => true }))).toContain('Name (empty)')
  })

  it('lists a switch whose real input is hidden, and points at its label', () => {
    document.body.innerHTML = `<main>
      <label id="sw"><input type="checkbox" checked aria-label="Job failed" style="display:none"><span>track</span></label>
      <label id="off"><input type="checkbox" disabled aria-label="Locked" style="display:none"><span>track</span></label></main>`
    const read = readScreen('untagged')
    expect(read.screen.elements).toHaveLength(1)
    expect(read.screen.elements[0]).toMatchObject({ role: 'input:checkbox' })
    expect(read.screen.elements[0].label).toContain('Job failed')
    expect(read.screen.elements[0].label).toContain('(checked)')
    expect(read.map.get('e1')?.id).toBe('sw')
  })

  it('leaves out the button of an open list, so a step picks from the list', () => {
    document.body.innerHTML = `<main><button aria-haspopup="listbox" aria-expanded="true">Connection</button>
      <button aria-expanded="true">Panel</button><div role="listbox"><div role="option">claude</div></div></main>`
    expect(readScreen('untagged').screen.elements.map(e => e.label)).toEqual(['claude'])
    expect(readScreen('untagged').screen.state).toContain('open in front, to choose from: Connection')
    document.querySelector('[role=listbox]')!.remove()
    expect(readScreen('untagged').screen.elements.map(e => e.label)).toEqual(['Connection (open)', 'Panel (open)'])
  })

  it('leaves out tools that only show on hover', () => {
    document.body.innerHTML = '<main><button>Step</button><div style="opacity:0"><span><button>Delete</button></span></div></main>'
    expect(readScreen('untagged').screen.elements.map(e => e.label)).toEqual(['Step'])
  })
})
