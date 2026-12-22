import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describePlaces } from '../src/describe.js'
import { blankComments, readTags } from '../src/markup.js'
import type { DraftPlace, SeenControl } from '../src/places.js'
import { applyInsertions, findTags, formatDiff, insertionsOf, readSource, writeInsertions, type Decision } from '../src/tagger.js'
import { readTranslations, type Translations } from '../src/translations.js'

type Want = { tour: string; label: string; route?: string } & Partial<SeenControl>
const button = (tour: string, label: string, more: Partial<Want> = {}): Want => ({ tour, label, ...more })
const link = (tour: string, label: string, to: string, more: Partial<Want> = {}): Want => ({ tour, label, kind: 'link', role: 'link', to, ...more })

function run(code: Record<string, string>, wants: Want[], translations: Translations = new Map()) {
  const files = Object.entries(code).map(([path, text]) => ({ path, text }))
  const places: DraftPlace[] = wants.map(w => ({ tour: w.tour, label: w.label, ...(w.route ? { route: w.route } : {}), suggested: true }))
  const controls = Object.fromEntries(wants.map(({ route: _r, tour, ...w }) => [tour, { tour: null, role: 'button', kind: 'button' as const, ...w }]))
  const decisions = findTags(places, controls, files, translations)
  const all = insertionsOf(decisions)
  const after = Object.fromEntries(files.map(f => [f.path, applyInsertions(f.text, all.filter(i => i.path === f.path))]))
  return { decisions, after, files, all }
}
const status = (d: Decision[]) => d.map(x => x.status)

describe('readTags', () => {
  it('reads JSX with code, strings and tags inside attributes', () => {
    const tags = readTags('<Button icon={<Plus size={1} />} onClick={() => { if (a > b) go("/x>") }} {...rest} disabled>New</Button>')
    expect(tags.map(t => t.name)).toEqual(['Button', 'Plus'])
    expect(tags[0].spread).toBe(true)
    expect(tags[0].attrs.map(a => a.name)).toEqual(['icon', 'onClick', 'disabled'])
  })
  it('leaves types and comparisons alone, and tags right after text', () => {
    expect(readTags("const [a] = useState<string>('x'); if (a < b) f<Row>(c)").map(t => t.name)).toEqual([])
    expect(readTags('<p>Hello<b>you</b></p>').map(t => t.name)).toEqual(['p', 'b'])
  })
  it('blanks comments without moving anything', () => {
    const text = '{/* <button>Old</button> */}\n<!-- <a>x</a> -->\n// <i>y</i>\n<input accept="image/*" /><b>*/</b>'
    const blank = blankComments(text)
    expect(blank.length).toBe(text.length)
    expect(readTags(blank).map(t => t.name)).toEqual(['input', 'b'])
  })
})

describe('findTags', () => {
  it('tags the innermost control and nothing else', () => {
    const { after } = run({ 'Menu.tsx': '<header><h1>Account</h1><Trigger asChild>\r\n  <Button\r\n    variant="ghost"><User /> Account</Button></Trigger></header>' }, [button('account', 'Account')])
    expect(after['Menu.tsx']).toBe('<header><h1>Account</h1><Trigger asChild>\r\n  <Button data-tour="account"\r\n    variant="ghost"><User /> Account</Button></Trigger></header>')
  })

  it('tells links apart by where they go', () => {
    const { after } = run({ 'Nav.tsx': '<><Link to="/orders">Orders</Link><Link to="/old-orders">Orders</Link></>' }, [link('nav-orders', 'Orders', '/orders')])
    expect(after['Nav.tsx']).toBe('<><Link data-tour="nav-orders" to="/orders">Orders</Link><Link to="/old-orders">Orders</Link></>')
  })

  it('prefers the code of the page the control is on', () => {
    const { decisions } = run({ 'pages/OrdersPage.tsx': '<button>Export</button>', 'pages/ContactsPage.tsx': '<button>Export</button>' },
      [button('contacts-export', 'Export', { route: '/contacts' })])
    expect(decisions[0]).toMatchObject({ status: 'found', candidate: { path: 'pages/ContactsPage.tsx' } })
  })

  it('changes nothing when two controls fit equally', () => {
    const { decisions, all } = run({ 'A.tsx': '<><button>Add</button><button>Add</button></>' }, [button('add', 'Add')])
    expect(status(decisions)).toEqual(['unclear'])
    expect(all).toEqual([])
  })

  it('changes nothing when one tag makes controls on two pages', () => {
    const { decisions, all } = run({ 'Shared.tsx': '<button>Export</button>' }, [button('a-export', 'Export', { route: '/a' }), button('b-export', 'Export', { route: '/b' })])
    expect(status(decisions)).toEqual(['missing', 'missing'])
    expect(all).toEqual([])
  })

  it('reads aria-label, component text props and checkboxes in a label', () => {
    const { after } = run({ 'S.tsx': '<><button aria-label="Close panel"><X/></button><NavItem label="Team" href="/team" /><label><input type="checkbox" /> Weekly summary</label></>' }, [
      button('close', 'Close panel'), link('nav-team', 'Team', '/team'), button('summary', 'Weekly summary', { kind: 'toggle', role: 'input:checkbox' })
    ])
    expect(after['S.tsx']).toBe('<><button data-tour="close" aria-label="Close panel"><X/></button><NavItem data-tour="nav-team" label="Team" href="/team" /><label><input data-tour="summary" type="checkbox" /> Weekly summary</label></>')
  })

  it('follows translation keys, Turkish letters included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'klavoz-i18n-'))
    try {
      mkdirSync(join(dir, 'locales'))
      writeFileSync(join(dir, 'locales', 'tr.json'), JSON.stringify({ nav: { settings: 'Ayarlar' }, data: { export: 'Dışa aktar' } }))
      writeFileSync(join(dir, 'locales', 'en.ts'), "export default { nav: { reports: 'Reports' }, 'x': `y` }")
      const t = readTranslations(dir)
      const { after } = run({ 'N.vue': `<a href="/ayarlar">{{ $t('nav.settings') }}</a><button>{{ t("export") }}</button><a :href="r">{{ t('nav.reports') }}</a>` },
        [link('nav-settings', 'AYARLAR', '/ayarlar'), button('data-export', 'DIŞA AKTAR'), link('nav-reports', 'Reports', '/reports')], t)
      expect(after['N.vue']).toBe(`<a data-tour="nav-settings" href="/ayarlar">{{ $t('nav.settings') }}</a><button data-tour="data-export">{{ t("export") }}</button><a data-tour="nav-reports" :href="r">{{ t('nav.reports') }}</a>`)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('tags a menu made from a list through a field of the item', () => {
    const { after } = run({ 'Nav.tsx': "const items = [\n  { to: '/orders', label: 'Orders' },\n  { to: '/team', label: 'Team' }\n]\nexport const Nav = () => items.map(item => <Link key={item.to} to={item.to}>{item.label}</Link>)" },
      [link('nav-orders', 'Orders', '/orders'), link('nav-team', 'Team', '/team')])
    expect(after['Nav.tsx']).toBe("const items = [\n  { to: '/orders', label: 'Orders', tour: 'nav-orders' },\n  { to: '/team', label: 'Team', tour: 'nav-team' }\n]\nexport const Nav = () => items.map(item => <Link data-tour={item.tour} key={item.to} to={item.to}>{item.label}</Link>)")
  })

  it('only explains a list whose type would refuse the field', () => {
    for (const list of ["const items: Item[] = [{ label: 'Orders' }]", "const items = [{ label: 'Orders' }] as const"]) {
      const { decisions, all } = run({ 'Nav.tsx': `${list}\nitems.map(i => <Link to={i.to}>{i.label}</Link>)` }, [link('nav-orders', 'Orders', '/orders')])
      expect(decisions[0]).toMatchObject({ status: 'missing', reason: expect.stringContaining('declared type') })
      expect(all).toEqual([])
    }
  })

  it('finds the page through the router, and the part of the texts through the file', () => {
    const same = "const { t } = useTranslation('NS')\n<><button onClick={add}>{t('list.new')}</button><form><button>{t('list.new')}</button></form><button type=\"submit\">{t('list.new')}</button></>"
    const { decisions } = run({
      'App.jsx': '<Routes><Route path="/settings/people" element={<Guard><UserList /></Guard>} /><Route path="/roles" element={<RoleList />} /></Routes>',
      'pages/RoleList.jsx': same.replace('NS', 'roles'), 'pages/UserList.jsx': same.replace('NS', 'users'), 'pages/Old.jsx': '<button>Add new</button>'
    }, [button('user-new', 'Add new', { route: '/settings/people', inForm: false }), button('role-new', 'Add new', { route: '/roles', inForm: false })],
    new Map([['add new', [{ key: 'list.new', space: 'users' }, { key: 'list.new', space: 'roles' }]]]))
    expect(decisions).toMatchObject([
      { status: 'found', candidate: { path: 'pages/UserList.jsx', line: 2 } }, { status: 'found', candidate: { path: 'pages/RoleList.jsx', line: 2 } }
    ])
  })

  it('takes the button of the page, not the one in a dialog that was still closed', () => {
    const code = '<><button>Add key</button><Modal footer={<button onClick={save}>Add key</button>}>x</Modal><Dialog><DialogTrigger><Button>Share</Button></DialogTrigger><DialogContent><Button>Share</Button></DialogContent></Dialog></>'
    const { after } = run({ 'K.tsx': code }, [button('key-add', 'Add key', { atOnce: true }), button('share', 'Share', { atOnce: true })])
    expect(after['K.tsx']).toBe(code.replace('<button>', '<button data-tour="key-add">').replace('<Button>', '<Button data-tour="share">'))
  })

  it('stays quick on a tag with very much in it', () => {
    const big = `<Item onClick={go}>${'{a} {b} text '.repeat(300)}</Item>`
    const from = Date.now()
    run({ 'Big.tsx': big.repeat(20) }, Array.from({ length: 50 }, (_, i) => button(`t${i}`, `${'some long label '.repeat(6)}${i}`)))
    expect(Date.now() - from).toBeLessThan(2000)
  })

  it('says when a tag is there but does not reach the page', () => {
    const { decisions } = run({ 'A.tsx': '<Button data-tour="x">Save all</Button>' }, [button('save-all', 'Save all')])
    expect(decisions[0]).toMatchObject({ status: 'missing', reason: expect.stringContaining('does not reach the page') })
  })
})

describe('writing', () => {
  it('shows a diff, writes, keeps line ends, and stops when a file changed meanwhile', () => {
    const dir = mkdtempSync(join(tmpdir(), 'klavoz-src-'))
    try {
      writeFileSync(join(dir, 'A.tsx'), '\ufeff<div>\r\n  <button>Go</button>\r\n</div>\r\n')
      writeFileSync(join(dir, 'latin.html'), Buffer.from([0x3c, 0x62, 0x3e, 0xfc]))
      const files = readSource(dir)
      expect(files.map(f => f.path)).toEqual(['A.tsx'])
      const all = insertionsOf(findTags([{ tour: 'go', label: 'Go', suggested: true }], { go: { tour: null, role: 'button', kind: 'button', label: 'Go' } }, files))
      expect(formatDiff(files, all)).toBe('A.tsx\n     2 - <button>Go</button>\n       + <button data-tour="go">Go</button>')
      expect(writeInsertions(dir, files, all)).toEqual(['A.tsx'])
      expect(readFileSync(join(dir, 'A.tsx'), 'utf8')).toBe('\ufeff<div>\r\n  <button data-tour="go">Go</button>\r\n</div>\r\n')
      expect(() => writeInsertions(dir, files, all)).toThrow(/changed while/)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('describePlaces', () => {
  const draft: DraftPlace[] = [
    { tour: 'add', label: 'Add', does: 'TODO: describe. "Add"', suggested: true },
    { tour: 'own', label: 'Own', does: 'Written by a person' }
  ]
  it('takes text and a choice from the model, and nothing else', async () => {
    const { decisions } = run({ 'A.tsx': '<><button>Add</button>{/* mail ada@example.com */}<button>Add</button></>' }, [button('add', 'Add')])
    let prompt = ''
    const r = await describePlaces({ places: draft, decisions, pages: [], ask: async q => { prompt = q.prompt; return '```json\n{"places":[{"tour":"add","does":"Add a\\n customer","pick":2,"route":"/evil"},{"tour":"own","does":"x"},{"tour":"new","does":"y"}]}\n```' } })
    expect(prompt).not.toContain('ada@example.com')
    expect(r.places).toEqual([{ tour: 'add', label: 'Add', does: 'Add a customer', suggested: true }, draft[1]])
    expect(r.decisions[0]).toMatchObject({ status: 'found', candidate: { line: 1 } })
    expect(draft[0].does).toMatch(/^TODO/)
  })
  it('keeps the draft when the answer is no JSON or the choice is out of range', async () => {
    const { decisions } = run({ 'A.tsx': '<><button>Add</button><button>Add</button></>' }, [button('add', 'Add')])
    const bad = await describePlaces({ places: draft, decisions, pages: [], ask: async () => 'sorry' })
    expect(bad.errors).toHaveLength(1)
    expect(bad.places).toEqual(draft)
    const wrong = await describePlaces({ places: draft, decisions, pages: [], ask: async () => '{"places":[{"tour":"add","pick":9}]}' })
    expect(status(wrong.decisions)).toEqual(['unclear'])
  })
})
