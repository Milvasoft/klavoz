import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parsePlaces } from '@klavoz/protocol'
import { findBrowser } from '../src/browser.js'
import { scan, type ScanResult } from '../src/scan.js'

const browser = findBrowser()

const layout = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title>
<style>.panel[hidden], [role=menu][hidden] { display: none } body { font: 14px sans-serif }</style></head><body>
<nav>
  <a href="/" data-tour="nav-home">Home</a>
  <a href="/orders">Orders</a>
  <a href="/settings">Settings</a>
  <a href="/logout">Sign out</a>
  <button id="account" aria-haspopup="menu" aria-expanded="false" onclick="const m = document.getElementById('account-menu'); m.hidden = !m.hidden; this.setAttribute('aria-expanded', String(!m.hidden))">Account</button>
  <div role="menu" id="account-menu" hidden><a role="menuitem" href="/profile">Profile</a></div>
</nav>
<main>${body}</main>
<div data-klavoz-ui><button>Ask Klavoz</button></div>
</body></html>`

const PAGES: Record<string, string> = {
  '/': layout('Home', '<h1>Home</h1><a href="https://example.com/docs">Docs</a>'),
  '/orders': layout('Orders', `<h1>Orders</h1><button data-tour="order-new">New order</button>
    <table><tbody><tr><td><a href="/orders/1">Order 1</a></td><td><button onclick="fetch('/api/delete')">Delete</button></td></tr></tbody></table>`),
  '/orders/1': layout('Order 1', '<h1>Order 1</h1><button onclick="fetch(\'/api/pay\')">Pay now</button>'),
  '/settings': layout('Settings', `<h1>Settings</h1>
    <div role="tablist">
      <button role="tab" aria-selected="true" onclick="show('general', this)">General</button>
      <button role="tab" aria-selected="false" onclick="show('data', this)">Data</button>
      <button role="tab" aria-selected="false" title="Remove all data" onclick="fetch('/api/wipe')">Delete everything</button>
    </div>
    <div class="panel" id="general"><label><input type="checkbox"> E-mail me a weekly summary</label></div>
    <div class="panel" id="data" hidden><button title="Download all records as CSV">Export data</button>
      <form onsubmit="fetch('/api/submit'); return false"><input placeholder="Import from URL"><button>Import</button></form></div>
    <script>function show(id, tab) { document.querySelectorAll('.panel').forEach(p => p.hidden = p.id !== id);
      document.querySelectorAll('[role=tab]').forEach(t => t.setAttribute('aria-selected', String(t === tab))) }</script>`),
  '/profile': layout('Profile', '<h1>Profile</h1><button onclick="fetch(\'/api/send\')">Send verification e-mail</button>'),
  '/logout': layout('Bye', '<h1>Signed out</h1>')
}

describe.skipIf(!browser)('scan (with a local browser)', () => {
  let server: Server
  let dir: string
  let base: string
  const hits: string[] = []
  let result: ScanResult

  beforeAll(async () => {
    // A static app from a folder, as a build output would be.
    dir = mkdtempSync(join(tmpdir(), 'klavoz-scan-app-'))
    for (const [route, html] of Object.entries(PAGES)) writeFileSync(join(dir, `${route === '/' ? 'index' : route.slice(1).replace(/\//g, '_')}.html`), html)
    server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname
      hits.push(path)
      const file = join(dir, `${path === '/' ? 'index' : path.slice(1).replace(/\//g, '_')}.html`)
      if (path.startsWith('/api/')) { res.writeHead(204).end(); return }
      if (!existsSync(file)) { res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>'); return }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(file))
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
    const address = server.address()
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/`
    result = await scan({ url: base, chrome: browser!, timing: { quietMs: 150, maxMs: 4000 } })
  }, 120_000)

  afterAll(async () => {
    await new Promise(r => server?.close(r))
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('visits the pages of the site and only those', () => {
    expect(result.pages.map(p => p.route).sort()).toEqual(['/', '/orders', '/orders/:id', '/profile', '/settings'])
    expect(result.errors).toEqual([])
  })

  it('never clicks or follows what the deny list stops', () => {
    expect(hits.filter(h => h.startsWith('/api/'))).toEqual([])
    expect(hits).not.toContain('/logout')
    expect(result.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Sign out' }),
      expect.objectContaining({ route: '/settings', label: expect.stringContaining('Delete everything') })
    ]))
  })

  it('maps navigation, menus, tabs and actions with their open chains', () => {
    const by = (label: string) => result.places.find(p => p.label === label)
    expect(by('Home')).toMatchObject({ tour: 'nav-home' })
    expect(by('Home')!.suggested).toBeUndefined()
    expect(by('Orders')).toMatchObject({ tour: 'nav-orders', suggested: true })
    expect(by('Orders')!.route).toBeUndefined()
    expect(by('Profile')).toMatchObject({ open: ['account'] })
    expect(by('New order')).toMatchObject({ tour: 'order-new', route: '/orders', open: ['nav-orders'] })
    expect(by('Data')).toMatchObject({ tour: 'settings-tab-data', route: '/settings', open: ['nav-settings'] })
    expect(by('Export data')).toMatchObject({ tour: 'settings-export-data', route: '/settings', open: ['nav-settings', 'settings-tab-data'], does: 'TODO: check. Download all records as CSV' })
    expect(by('E-mail me a weekly summary')).toMatchObject({ route: '/settings', open: ['nav-settings'] })
  })

  it('leaves out rows, form controls, other sites and Klavoz itself', () => {
    const labels = result.places.map(p => p.label)
    for (const label of ['Order 1', 'Import', 'Import from URL', 'Docs', 'Ask Klavoz']) expect(labels).not.toContain(label)
    expect(() => parsePlaces({ places: result.places })).not.toThrow()
  })
})
