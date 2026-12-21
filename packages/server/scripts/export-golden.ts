/**
 * Writes adapters/shared/golden/server.json: requests to this server and what it does with them (the request checks,
 * what it sends to the model, what it answers, the mock model's steps). The .NET and Python adapters replay these cases
 * against their ports. Run after changing the server: pnpm --filter @klavoz/server export-golden
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { AppKnowledge, ModelOption, TourNextRequest } from '@klavoz/protocol'
import { mockStep } from '../src/providers/mock.js'
import type { CompleteRequest, KlavozProvider, StreamChunk, StreamRequest } from '../src/providers/types.js'
import { createKlavozServer } from '../src/server.js'
import type { KlavozServerOptions } from '../src/server.js'
import { HttpError, chatRequest, tourFinishRequest, tourNextRequest } from '../src/validate.js'

const knowledge: AppKnowledge = {
  app: { name: 'Acme CRM', description: 'A small CRM: contacts, deals and tasks, from the sidebar.' },
  goals: [
    { id: 'create-contact', match: ['contact', 'kişi'], hint: 'Contacts in the sidebar, then New contact, fill Name, Save.', doneWhen: 'the state says contact-saved' },
    { id: 'deal', match: ['deal', 'fırsat'], hint: 'Deals in the sidebar; then New deal.', doneWhen: 'Deal saved.' }
  ],
  places: [{ tour: 'nav-contacts', label: 'Contacts', does: 'people' }, { tour: 'contact-new', label: 'New contact', route: '/contacts', open: ['nav-contacts'] }]
}

const screen = (over: Partial<TourNextRequest['screen']> = {}): TourNextRequest['screen'] => ({
  route: '/dashboard',
  title: 'Dashboard',
  state: '',
  unmet: [],
  elements: [
    { id: 'e1', role: 'link', label: 'Deals', tour: 'nav-deals' },
    { id: 'e2', role: 'link', label: 'Contacts', tour: 'nav-contacts' },
    { id: 'e3', role: 'button', label: 'Settings', tour: null }
  ],
  ...over
})

const tour = (over: Partial<TourNextRequest> = {}): TourNextRequest =>
  ({ tourId: 't1', goal: 'How do I create a contact?', mode: 'tagged', steps: [], screen: screen(), ...over })

// ---- request checks ----

function check(read: (body: unknown) => unknown, body: unknown) {
  try { return { result: read(body) } } catch (e) {
    if (e instanceof HttpError) return { error: { status: e.status, message: e.message } }
    throw e
  }
}

const validation = {
  tourNext: [
    null, [], 'text', {}, { goal: '   ' }, { goal: 'x' }, { goal: 'x', screen: [] },
    { goal: 'x', screen: {}, mode: 'other' },
    { goal: 12, screen: {}, mode: null },
    {
      tourId: 77, goal: '  add  a contact ', mode: 'tagged', model: 'mock/mock', screenMs: -5, locale: 'tr-TR-with-a-long-tail-x', hint: '  ', version: '  1.2.3  ',
      screen: {
        route: '/x', title: 9, state: { no: 1 }, unmet: ['a', 3, null, 'b'],
        elements: [{ id: 'e1', role: 'button', label: 'Save', tour: 'save' }, { id: '', label: 'no id' }, 'junk', { id: 5, role: null, label: 1.5, tour: 3 }, { id: 'e-123456789012345678901', role: 'r'.repeat(50) }]
      },
      steps: [{ target: 'e1', text: 'Click', outcome: 'done' }, { target: 3, text: null, outcome: 'nope' }, 'junk'],
      userData: { connections: ['order-api', '', '  ', 5, 'billing'], none: [], notList: 'x' }
    },
    { goal: 'x', screen: { elements: 'no' }, screenMs: 1e400, model: '', locale: '', hint: 'Use the menu', userData: [] },
    { goal: 'x'.repeat(4100), screen: { route: 'r'.repeat(1100) } }
  ],
  tourFinish: [
    null, {}, { outcome: 'won' },
    { tourId: 't1', mode: 'tagged', outcome: 'done', goalReached: true, steps: 3.7 },
    { tourId: 5, outcome: 'closed', goalReached: 'yes', steps: -2 },
    { outcome: 'goal', mode: 'bad' }
  ],
  chat: [
    null, {}, { messages: 'x' }, { messages: [] }, { messages: [{ role: 'assistant', content: 'Hi' }] },
    { messages: [{ role: 'user', content: '   ' }, { role: 'system', content: 'x' }] },
    {
      messages: [{ role: 'assistant', content: 'Welcome' }, { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }, 'junk', { role: 'user', content: 'How do I add a contact?' }],
      settings: { model: 'mock/mock', temperature: 3, maxTokens: 99999.5 }, allowTours: false, page: { route: '/c', title: 7 },
      userData: { teams: ['Sales'] }, locale: 'en'
    },
    { messages: Array.from({ length: 35 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` })), settings: { temperature: -1, maxTokens: 0 }, allowTours: 'yes', page: 'x' }
  ]
}

// ---- the mock model ----

const mockCases: Array<{ request: TourNextRequest; knowledge: AppKnowledge | null }> = [
  { request: tour(), knowledge },
  { request: tour(), knowledge: null },
  { request: tour({ goal: 'Yeni kişi nasıl eklenir?' }), knowledge },
  { request: tour({ screen: screen({ state: 'BLOCKING dialog: Discard changes?', elements: [{ id: 'e1', role: 'button', label: 'Cancel' }, { id: 'e2', role: 'button', label: 'Keep editing' }] }) }), knowledge },
  { request: tour({ screen: screen({ state: 'blocking', elements: [{ id: 'e1', role: 'button', label: '×' }] }) }), knowledge },
  { request: tour({ screen: screen({ unmet: ['Name is required'], elements: [{ id: 'e1', role: 'input:text', label: 'Name (empty)' }, { id: 'e2', role: 'button', label: 'Save' }] }) }), knowledge },
  { request: tour({ screen: screen({ state: 'marks: contact-saved' }) }), knowledge },
  { request: tour({ screen: screen({ state: 'Contact created' }) }), knowledge: null },
  { request: tour({ steps: [{ target: 'nav-contacts', text: 'Click Contacts.', outcome: 'done' }], screen: screen({ route: '/contacts', elements: [{ id: 'e1', role: 'link', label: 'Contacts', tour: 'nav-contacts' }, { id: 'e2', role: 'button', label: 'New contact', tour: 'contact-new' }] }) }), knowledge },
  { request: tour({ goal: 'Open the moon base', screen: screen() }), knowledge: null },
  { request: tour({ goal: 'Open the moon base', locale: 'tr' }), knowledge: null },
  { request: tour({ goal: 'create a deal', screen: screen({ state: 'Deal saved.' }) }), knowledge },
  { request: tour({ goal: 'create a deal', screen: screen({ unmet: ['Title'], elements: [{ id: 'e1', role: 'button', label: 'Save deal' }, { id: 'e2', role: 'link', label: 'New deal' }, { id: 'e3', role: 'checkbox', label: 'Deal open (checked)' }] }) }), knowledge }
]

// ---- whole requests, with a model that answers what the case says ----

interface Script { complete?: Array<string | { error: string }>; stream?: Array<StreamChunk | { error: string }> }

interface Recorded {
  complete: Array<Omit<CompleteRequest, 'signal' | 'tour' | 'knowledge'> & { hasTour: boolean }>
  stream: Array<{ model: string; system: string; messages: StreamRequest['messages']; tools: string[]; temperature: number | null; maxTokens: number | null }>
}

function scripted(script: Script, recorded: Recorded): KlavozProvider {
  const answers = [...(script.complete ?? [])]
  return {
    name: 'script',
    async complete(r) {
      recorded.complete.push({ model: r.model, system: r.system, prompt: r.prompt, maxTokens: r.maxTokens, temperature: r.temperature, effort: r.effort, json: r.json, hasTour: !!r.tour })
      const a = answers.shift() ?? ''
      if (typeof a !== 'string') throw new Error(a.error)
      return { text: a, inputTokens: 100, outputTokens: 20, model: r.model }
    },
    async *stream(r) {
      recorded.stream.push({ model: r.model, system: r.system, messages: r.messages, tools: (r.tools ?? []).map(t => t.name), temperature: r.temperature ?? null, maxTokens: r.maxTokens ?? null })
      for (const c of script.stream ?? []) {
        if ('error' in c) throw new Error(c.error)
        yield c
      }
    }
  }
}

interface HttpCase {
  name: string
  options?: Omit<KlavozServerOptions, 'providers' | 'logger' | 'userData'> & { userData?: Record<string, string[]>; mock?: boolean }
  script?: Script
  request: { method: string; path: string; headers?: Record<string, string>; body?: unknown; rawBody?: string }
}

const priced: ModelOption[] = [{ id: 'script/fast', label: 'Fast', provider: 'script', price: { input: 1, output: 5 } }, { id: 'script/big', label: 'Big', provider: 'script' }]

const httpCases: HttpCase[] = [
  { name: 'health', request: { method: 'GET', path: '/health' } },
  { name: 'config', request: { method: 'GET', path: '/v1/config' } },
  { name: 'config with mock only', options: { mock: true, models: [] }, request: { method: 'GET', path: '/v1/config' } },
  { name: 'config with knowledge', options: { knowledge, tourModel: 'script/missing', defaultModel: 'script/big' }, request: { method: 'GET', path: '/v1/config' } },
  { name: 'unknown path', request: { method: 'GET', path: '/v1/nothing' } },
  { name: 'wrong method', request: { method: 'GET', path: '/v1/chat' } },
  { name: 'head on a GET route', request: { method: 'HEAD', path: '/health' } },
  { name: 'preflight', options: { allowedOrigins: ['https://app.example'] }, request: { method: 'OPTIONS', path: '/v1/chat', headers: { origin: 'https://app.example' } } },
  { name: 'preflight from elsewhere', options: { allowedOrigins: ['https://app.example'] }, request: { method: 'OPTIONS', path: '/v1/chat', headers: { origin: 'https://evil.example' } } },
  { name: 'origin not allowed', options: { allowedOrigins: ['https://app.example'] }, request: { method: 'GET', path: '/v1/config', headers: { origin: 'https://evil.example' } } },
  { name: 'chrome extension', options: { allowedOrigins: ['chrome-extension://*'] }, request: { method: 'GET', path: '/v1/config', headers: { origin: 'chrome-extension://abc' } } },
  { name: 'no key', options: { keys: { public: ['pk'], admin: ['ak'] } }, request: { method: 'GET', path: '/v1/config' } },
  { name: 'public key', options: { keys: { public: ['pk'], admin: ['ak'] } }, request: { method: 'GET', path: '/v1/config', headers: { authorization: 'Bearer pk' } } },
  { name: 'key in the query', options: { keys: { public: ['pk'] } }, request: { method: 'GET', path: '/v1/config?key=pk' } },
  { name: 'stats need admin', options: { keys: { public: ['pk'], admin: ['ak'] } }, request: { method: 'GET', path: '/v1/tour/stats', headers: { authorization: 'bearer pk' } } },
  { name: 'stats', options: { keys: { public: ['pk'], admin: ['ak'] } }, request: { method: 'GET', path: '/v1/tour/stats', headers: { authorization: 'Bearer ak' } } },
  { name: 'base path', options: { basePath: 'klavoz/' }, request: { method: 'GET', path: '/klavoz/health/' } },
  { name: 'outside the base path', options: { basePath: '/klavoz' }, request: { method: 'GET', path: '/health' } },
  { name: 'empty body', request: { method: 'POST', path: '/v1/tour/next', rawBody: '  ' } },
  { name: 'bad json', request: { method: 'POST', path: '/v1/tour/next', rawBody: '{nope' } },
  { name: 'body too large', request: { method: 'POST', path: '/v1/tour/finish', rawBody: JSON.stringify({ outcome: 'done', pad: 'x'.repeat(270 * 1024) }) } },
  { name: 'unknown model', request: { method: 'POST', path: '/v1/tour/next', body: tour({ model: 'script/none' }) } },
  {
    name: 'tour step',
    options: { knowledge, userData: { connections: ['server-api'], teams: ['Ops'] } },
    script: { complete: ['{"target":"e2","text":"Click Contacts.","waitFor":"route","done":false}'] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour({ userData: { connections: ['order-api', 'server-api'] }, locale: 'en', hint: 'Use the sidebar' }) }
  },
  {
    name: 'tour step with the big model',
    options: { knowledge },
    script: { complete: ['Sure: {"target":"e9","text":"Click Nowhere.","waitFor":"click","done":false}'] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour({ model: 'script/big' }) }
  },
  {
    name: 'tour step asked again',
    script: { complete: ['I am not sure {what} to do', '{"target":"e1","text":"Open Deals.","waitFor":"route","done":false}'] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  {
    name: 'tour step in prose twice',
    script: { complete: ['Hmm.', '  Open   the menu on the left.  '] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  {
    name: 'tour step unreadable twice',
    script: { complete: ['{broken', '{still broken'] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  {
    name: 'tour step call fails',
    script: { complete: [{ error: 'boom' }] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  {
    name: 'second tour step call fails',
    script: { complete: ['nope {', { error: 'boom' }] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  {
    name: 'tour step with the mock model',
    options: { knowledge, mock: true, models: [] },
    request: { method: 'POST', path: '/v1/tour/next', body: tour() }
  },
  { name: 'tour finish', request: { method: 'POST', path: '/v1/tour/finish', body: { tourId: 't1', mode: 'tagged', outcome: 'done', goalReached: true, steps: 3 } } },
  { name: 'tour finish, bad outcome', request: { method: 'POST', path: '/v1/tour/finish', body: { outcome: 'x' } } },
  {
    name: 'chat',
    options: { knowledge, userData: { teams: ['Ops'] } },
    script: { stream: [{ type: 'delta', text: 'Hello ' }, { type: 'delta', text: '' }, { type: 'delta', text: 'there.' }, { type: 'usage', inputTokens: 50, outputTokens: 7 }] },
    request: {
      method: 'POST', path: '/v1/chat',
      body: { messages: [{ role: 'user', content: 'Hi' }], page: { route: '/c "x"', title: 'Contacts' }, userData: { teams: ['Sales', 'Ops'], tags: ['vip'] }, locale: 'en-US', settings: { temperature: 0.3, maxTokens: 300 } }
    }
  },
  {
    name: 'chat starts a tour',
    options: { knowledge },
    script: { stream: [{ type: 'delta', text: 'Let me show you.' }, { type: 'tool', name: 'show_me', input: { goal: 'add contact' } }, { type: 'delta', text: 'ignored' }, { type: 'tool', name: 'show_me', input: { goal: 'again' } }, { type: 'usage', inputTokens: 10, outputTokens: null }] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'How do I add a contact?' }] } }
  },
  {
    name: 'chat tour goal after earlier questions',
    script: { stream: [{ type: 'tool', name: 'show_me', input: { goal: 'add a contact to Sales' } }] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'Contacts in Sales?' }, { role: 'user', content: '  show   me ' }] } }
  },
  {
    name: 'chat tour goal the same as the question',
    script: { stream: [{ type: 'tool', name: 'show_me', input: { goal: 'show me' } }, { type: 'tool', name: 'other', input: {} }] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'first' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'show me' }] } }
  },
  {
    name: 'chat without tours',
    script: { stream: [{ type: 'tool', name: 'show_me', input: { goal: 'x' } }, { type: 'delta', text: 'No tours.' }] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'How?' }], allowTours: false, settings: { model: 'script/big' } } }
  },
  {
    name: 'chat fails',
    script: { stream: [{ type: 'delta', text: 'Part' }, { error: 'upstream down' }] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'Hi' }] } }
  },
  {
    name: 'chat with the mock model',
    options: { mock: true, models: [] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'Kişi nasıl eklenir?' }] } }
  },
  {
    name: 'chat with the mock model, no tours',
    options: { mock: true, models: [] },
    request: { method: 'POST', path: '/v1/chat', body: { messages: [{ role: 'user', content: 'Hello there' }], allowTours: false } }
  }
]

/** Times differ between runs: the golden files keep them as 0. */
function steady(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(steady)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'modelMs' ? 0 : steady(v)]))
  return value
}

async function runHttp(c: HttpCase) {
  const recorded: Recorded = { complete: [], stream: [] }
  const { userData, mock, ...rest } = c.options ?? {}
  const server = createKlavozServer({
    models: priced,
    tourModel: 'script/fast',
    defaultModel: 'script/fast',
    limits: false,
    replay: false,
    ...rest,
    providers: mock ? { mock: true } : { custom: { script: scripted(c.script ?? {}, recorded) } },
    ...(userData ? { userData: async () => userData } : {}),
    logger: { info: () => undefined, warn: () => undefined }
  })
  const r = c.request
  const body = r.rawBody ?? (r.body === undefined ? undefined : JSON.stringify(r.body))
  const response = await server.fetch(new Request(`http://test${r.path}`, { method: r.method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...r.headers }, body }))
  const text = await response.text()
  const headers = Object.fromEntries([...response.headers].filter(([k]) => k !== 'content-length').sort(([a], [b]) => a.localeCompare(b)))
  const isSse = (response.headers.get('content-type') ?? '').startsWith('text/event-stream')
  return {
    name: c.name,
    options: c.options ?? {},
    script: c.script ?? {},
    request: r.rawBody && r.rawBody.length > 1000 ? { ...r, rawBody: undefined, rawBodyBytes: r.rawBody.length } : r,
    response: {
      status: response.status,
      headers,
      ...(isSse
        ? { events: text.split('\n\n').filter(b => b.startsWith('data: ')).map(b => steady(JSON.parse(b.slice(6)))) }
        : { body: text ? steady(JSON.parse(text)) : null })
    },
    calls: recorded
  }
}

const out = resolve(process.cwd(), '../../adapters/shared/golden/server.json')
const golden = {
  $comment: 'Written by packages/server/scripts/export-golden.ts from @klavoz/server. Do not edit by hand. Defaults of every http case: models ' +
    'script/fast (price 1/5) and script/big, tourModel and defaultModel script/fast, limits and replay off, a provider "script" that answers from ' +
    '"script" (complete: the answers in turn, 100 input and 20 output tokens each; stream: the chunks), or the mock model when options.mock is true.',
  validation: {
    tourNext: validation.tourNext.map(body => ({ body, ...check(tourNextRequest, body) })),
    tourFinish: validation.tourFinish.map(body => ({ body, ...check(tourFinishRequest, body) })),
    chat: validation.chat.map(body => ({ body, ...check(chatRequest, body) }))
  },
  mock: mockCases.map(c => ({ ...c, step: mockStep(c.request, c.knowledge) })),
  http: [] as unknown[]
}
for (const c of httpCases) golden.http.push(await runHttp(c))
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify(golden, null, 2)}\n`)
console.log(`wrote ${out}`)
