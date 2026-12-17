import { afterEach, describe, expect, it } from 'vitest'
import { APPLIED_ATTR, applyTags, clearStaleTags, TagApplier } from '../src/lib/tags.js'

const wait = (ms = 80) => new Promise(r => setTimeout(r, ms))

describe('applyTags', () => {
  it('sets data-tour on matching elements and marks them', () => {
    document.body.innerHTML = '<button id="new">New contact</button><a href="/c">Contacts</a>'
    const n = applyTags(document, [{ name: 'contact-new', selector: '#new' }, { name: 'contacts', selector: 'a[href="/c"]' }])
    expect(n).toBe(2)
    expect(document.querySelector('#new')!.getAttribute('data-tour')).toBe('contact-new')
    expect(document.querySelector('#new')!.getAttribute(APPLIED_ATTR)).toBe('contact-new')
    expect(document.querySelector('a')!.getAttribute('data-tour')).toBe('contacts')
  })

  it('never overwrites a tag the app set itself', () => {
    document.body.innerHTML = '<button id="b" data-tour="app-own">x</button>'
    applyTags(document, [{ name: 'mine', selector: '#b' }])
    expect(document.querySelector('#b')!.getAttribute('data-tour')).toBe('app-own')
    expect(document.querySelector('#b')!.hasAttribute(APPLIED_ATTR)).toBe(false)
  })

  it('ignores invalid selectors and Klavoz UI', () => {
    document.body.innerHTML = '<div data-klavoz-ui><button class="x">in ui</button></div><button class="x">page</button>'
    expect(applyTags(document, [{ name: 'bad', selector: '##' }, { name: 'x', selector: 'button.x' }])).toBe(1)
  })

  it('removes stale tags it set, keeps the app ones', () => {
    document.body.innerHTML = '<button id="a">a</button><button id="b" data-tour="app">b</button>'
    applyTags(document, [{ name: 'a', selector: '#a' }])
    clearStaleTags(document, [])
    expect(document.querySelector('#a')!.hasAttribute('data-tour')).toBe(false)
    expect(document.querySelector('#a')!.hasAttribute(APPLIED_ATTR)).toBe(false)
    expect(document.querySelector('#b')!.getAttribute('data-tour')).toBe('app')
  })
})

describe('TagApplier', () => {
  let applier: TagApplier | null = null
  afterEach(() => {
    applier?.destroy()
    applier = null
  })

  it('re-applies after an SPA re-render replaces the element', async () => {
    document.body.innerHTML = '<div id="root"><nav><button class="new">New contact</button></nav></div>'
    applier = new TagApplier(document, 10)
    applier.start()
    applier.set([{ name: 'contact-new', selector: '#root nav > button.new' }])
    expect(document.querySelector('.new')!.getAttribute('data-tour')).toBe('contact-new')

    // A framework re-render: the whole subtree is replaced by fresh nodes.
    document.querySelector('#root')!.innerHTML = '<nav><button class="new">New contact</button></nav>'
    expect(document.querySelector('.new')!.hasAttribute('data-tour')).toBe(false)
    await wait()
    expect(document.querySelector('.new')!.getAttribute('data-tour')).toBe('contact-new')
  })

  it('tags elements that appear later (route change) and restores a dropped attribute', async () => {
    document.body.innerHTML = '<div id="root"></div>'
    applier = new TagApplier(document, 10)
    applier.start()
    applier.set([{ name: 'contact-save', selector: 'form button[type=submit]' }])
    expect(applier.applied).toBe(0)

    document.querySelector('#root')!.innerHTML = '<form><input name="n" /><button type="submit">Save</button></form>'
    await wait()
    const btn = document.querySelector('button')!
    expect(btn.getAttribute('data-tour')).toBe('contact-save')
    expect(applier.applied).toBe(1)

    btn.removeAttribute('data-tour')
    await wait()
    expect(btn.getAttribute('data-tour')).toBe('contact-save')
  })

  it('updates when rules change and cleans up on destroy', async () => {
    document.body.innerHTML = '<button id="a">a</button><button id="b">b</button>'
    applier = new TagApplier(document, 10)
    applier.start()
    applier.set([{ name: 'a', selector: '#a' }])
    applier.set([{ name: 'b', selector: '#b' }])
    expect(document.querySelector('#a')!.hasAttribute('data-tour')).toBe(false)
    expect(document.querySelector('#b')!.getAttribute('data-tour')).toBe('b')
    applier.destroy()
    applier = null
    expect(document.querySelector('#b')!.hasAttribute('data-tour')).toBe(false)
  })
})
