import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useKlavoz } from '@klavoz/react'

interface Contact { id: number; name: string; email: string; company: string }
interface Deal { id: number; title: string; amount: number; contactId: number }

/** A tiny history router, so the demo has real URL changes for the tour to follow. */
function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(window.location.pathname)
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = (to: string) => { window.history.pushState({}, '', to); setPath(to) }
  return [path, go]
}

function Link({ to, go, children, tour, active }: { to: string; go: (to: string) => void; children: ReactNode; tour: string; active?: boolean }) {
  return (
    <a href={to} data-tour={tour} className={active ? 'active' : ''} onClick={e => { e.preventDefault(); go(to) }}>{children}</a>
  )
}

export function App() {
  const [path, go] = usePath()
  const [contacts, setContacts] = useState<Contact[]>([
    { id: 1, name: 'Ada Lovelace', email: 'ada@example.com', company: 'Analytical Engines' },
    { id: 2, name: 'Alan Turing', email: 'alan@example.com', company: 'Bletchley' }
  ])
  const [deals, setDeals] = useState<Deal[]>([{ id: 1, title: 'Engine upgrade', amount: 12000, contactId: 1 }])
  const [toast, setToast] = useState('')

  const flash = (text: string) => { setToast(text); setTimeout(() => setToast(''), 6000) }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">Acme CRM</div>
        <nav>
          <Link to="/" go={go} tour="nav-dashboard" active={path === '/'}>Dashboard</Link>
          <Link to="/contacts" go={go} tour="nav-contacts" active={path.startsWith('/contacts')}>Contacts</Link>
          <Link to="/deals" go={go} tour="nav-deals" active={path.startsWith('/deals')}>Deals</Link>
          <Link to="/settings" go={go} tour="nav-settings" active={path === '/settings'}>Settings</Link>
        </nav>
        <p className="hint">This is a demo app. Open the help bubble at the bottom right and ask how to do something.</p>
      </aside>
      <main>
        {toast && <div role="alert" className="toast" data-tour-state={toast.startsWith('Contact') ? 'contact-saved' : toast.startsWith('Deal') ? 'deal-saved' : 'export-ready'}>{toast}</div>}
        {path === '/' && <Dashboard contacts={contacts.length} deals={deals} />}
        {path === '/contacts' && <Contacts contacts={contacts} go={go} />}
        {path === '/contacts/new' && <ContactForm onSave={c => { setContacts(list => [...list, { ...c, id: Date.now() }]); flash(`Contact saved: ${c.name}`); go('/contacts') }} onCancel={() => go('/contacts')} />}
        {path === '/deals' && <Deals deals={deals} contacts={contacts} go={go} />}
        {path === '/deals/new' && <DealForm contacts={contacts} onSave={d => { setDeals(list => [...list, { ...d, id: Date.now() }]); flash(`Deal saved: ${d.title}`); go('/deals') }} onCancel={() => go('/deals')} />}
        {path === '/settings' && <Settings contacts={contacts} deals={deals} onExport={() => flash('Export ready: acme-crm.csv')} />}
      </main>
    </div>
  )
}

function Dashboard({ contacts, deals }: { contacts: number; deals: Deal[] }) {
  return (
    <section>
      <h1>Dashboard</h1>
      <div className="cards">
        <div className="card"><span>Contacts</span><strong>{contacts}</strong></div>
        <div className="card"><span>Open deals</span><strong>{deals.length}</strong></div>
        <div className="card"><span>Pipeline</span><strong>${deals.reduce((s, d) => s + d.amount, 0).toLocaleString()}</strong></div>
      </div>
    </section>
  )
}

function Contacts({ contacts, go }: { contacts: Contact[]; go: (to: string) => void }) {
  return (
    <section>
      <header className="page-head"><h1>Contacts</h1><button className="primary" data-tour="contact-new" onClick={() => go('/contacts/new')}>New contact</button></header>
      <table><thead><tr><th>Name</th><th>Company</th></tr></thead>
        <tbody>{contacts.map(c => <tr key={c.id}><td>{c.name}</td><td>{c.company}</td></tr>)}</tbody></table>
    </section>
  )
}

/** The form reports what still blocks saving to Klavoz, from the same check the Save button runs. */
function ContactForm({ onSave, onCancel }: { onSave: (c: Omit<Contact, 'id'>) => void; onCancel: () => void }) {
  const { klavoz } = useKlavoz()
  const [form, setForm] = useState({ name: '', email: '', company: '' })
  const errors = useMemo(() => {
    const list: string[] = []
    if (!form.name.trim()) list.push('Name is required')
    if (!/^\S+@\S+\.\S+$/.test(form.email)) list.push('A valid e-mail is required')
    return list
  }, [form])
  useEffect(() => { klavoz.setRequirements('contact-form', errors); return () => klavoz.setRequirements('contact-form', []) }, [klavoz, errors])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (errors.length) return
    onSave(form)
    klavoz.goalReached()
  }
  return (
    <section>
      <h1>New contact</h1>
      <form onSubmit={submit} className="form" data-tour-scope="contact-form">
        <label>Name<input data-tour="contact-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Full name" /></label>
        <label>E-mail<input data-tour="contact-email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" /></label>
        <label>Company<input data-tour="contact-company" value={form.company} onChange={e => setForm({ ...form, company: e.target.value })} placeholder="Optional" /></label>
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary" data-tour="contact-save" disabled={errors.length > 0}>Save contact</button>
        </div>
      </form>
    </section>
  )
}

function Deals({ deals, contacts, go }: { deals: Deal[]; contacts: Contact[]; go: (to: string) => void }) {
  return (
    <section>
      <header className="page-head"><h1>Deals</h1><button className="primary" data-tour="deal-new" onClick={() => go('/deals/new')}>New deal</button></header>
      <table><thead><tr><th>Title</th><th>Amount</th><th>Contact</th></tr></thead>
        <tbody>{deals.map(d => <tr key={d.id}><td>{d.title}</td><td>${d.amount.toLocaleString()}</td><td>{contacts.find(c => c.id === d.contactId)?.name}</td></tr>)}</tbody></table>
    </section>
  )
}

function DealForm({ contacts, onSave, onCancel }: { contacts: Contact[]; onSave: (d: Omit<Deal, 'id'>) => void; onCancel: () => void }) {
  const { klavoz } = useKlavoz()
  const [form, setForm] = useState({ title: '', amount: '', contactId: '' })
  const errors = useMemo(() => {
    const list: string[] = []
    if (!form.title.trim()) list.push('Title is required')
    if (!(Number(form.amount) > 0)) list.push('Amount must be more than zero')
    if (!form.contactId) list.push('Pick the contact this deal belongs to')
    return list
  }, [form])
  useEffect(() => { klavoz.setRequirements('deal-form', errors); return () => klavoz.setRequirements('deal-form', []) }, [klavoz, errors])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (errors.length) return
    onSave({ title: form.title, amount: Number(form.amount), contactId: Number(form.contactId) })
    klavoz.goalReached()
  }
  return (
    <section>
      <h1>New deal</h1>
      <form onSubmit={submit} className="form" data-tour-scope="deal-form">
        <label>Title<input data-tour="deal-title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="What is being sold" /></label>
        <label>Amount<input data-tour="deal-amount" type="number" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="0" /></label>
        <label>Contact
          <select data-tour="deal-contact" value={form.contactId} onChange={e => setForm({ ...form, contactId: e.target.value })}>
            <option value="">Choose a contact</option>
            {contacts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary" data-tour="deal-save" disabled={errors.length > 0}>Save deal</button>
        </div>
      </form>
    </section>
  )
}

/** Export is behind a tab of another page: a tour finds it through klavoz.map.json, not on the screen. */
function Settings({ contacts, deals, onExport }: { contacts: Contact[]; deals: Deal[]; onExport: () => void }) {
  const { klavoz } = useKlavoz()
  const [tab, setTab] = useState<'general' | 'data'>('general')
  const download = () => {
    // A quote in front keeps a spreadsheet from running a cell as a formula.
    const cell = (v: string | number) => `"${String(v).replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"`
    const rows = [['type', 'name', 'detail'], ...contacts.map(c => ['contact', c.name, c.company]), ...deals.map(d => ['deal', d.title, d.amount])]
    const url = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }))
    Object.assign(document.createElement('a'), { href: url, download: 'acme-crm.csv' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    onExport()
    klavoz.goalReached()
  }
  return (
    <section>
      <h1>Settings</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'general'} data-tour="settings-tab-general" onClick={() => setTab('general')}>General</button>
        <button role="tab" aria-selected={tab === 'data'} data-tour="settings-tab-data" onClick={() => setTab('data')}>Data</button>
      </div>
      {tab === 'general'
        ? <label className="row"><input type="checkbox" data-tour="settings-summary" /> E-mail me a weekly summary</label>
        : <button data-tour="settings-export" onClick={download}>Export data</button>}
    </section>
  )
}
