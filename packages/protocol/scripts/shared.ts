/**
 * What the server adapters in other languages (adapters/dotnet, adapters/python) take from this package:
 * - prompts.json: the fixed prompt text and the show_me tool, which they embed instead of copying it by hand;
 * - golden/protocol.json: requests with the exact strings the TypeScript functions build from them, so the ports of
 *   those functions can be checked byte for byte.
 * scripts/export-prompts.ts writes both; test/shared.test.ts fails when the committed files are out of date.
 */
import { MAX_PLACES } from '../src/places.js'
import { MAX_ELEMENTS, MAX_HISTORY, MAX_STEPS, TOUR_MARKER, TOUR_RULES, parseStep, tourInput, tourInstructions } from '../src/prompt.js'
import { CHAT_TEXT, SHOW_ME_DESCRIPTION, chatInstructions, showMeTool } from '../src/tools.js'
import type { AppKnowledge, AppPlace, TourNextRequest } from '../src/types.js'

export function buildPrompts() {
  return {
    $comment: 'Written by packages/protocol/scripts/export-prompts.ts from @klavoz/protocol. Do not edit by hand.',
    limits: { maxElements: MAX_ELEMENTS, maxHistory: MAX_HISTORY, maxSteps: MAX_STEPS, maxPlaces: MAX_PLACES },
    tour: { marker: TOUR_MARKER, rules: TOUR_RULES },
    chat: CHAT_TEXT,
    showMe: { name: showMeTool.name, description: SHOW_ME_DESCRIPTION, schema: showMeTool.schema }
  }
}

const acme: AppKnowledge = {
  app: { name: 'Acme "CRM"', description: 'A small CRM:\n  contacts, deals   and tasks, from the sidebar. {name} stays as it is.' },
  goals: [
    { id: 'create-contact', match: ['contact', 'KİŞİ'], hint: 'Contacts in the sidebar, then New contact, fill Name, Save.', doneWhen: 'the state says contact-saved' },
    { id: 'deal', match: ['deal'], hint: 'Deals, then New deal.' },
    { id: 'task', match: ['task'], hint: 'Tasks, then Add.' },
    { id: 'report', match: ['report'], hint: 'Reports in the top bar.', doneWhen: 'the report is shown' }
  ],
  places: [
    { tour: 'nav-contacts', label: 'Contacts', does: 'people and companies you work with' },
    { tour: 'contact-new', label: 'New contact', route: '/contacts', open: ['nav-contacts'], does: 'adds a contact', needs: 'a saved account' },
    { tour: 'settings-tab-users', label: 'Users', route: '/settings', open: ['nav-settings', 'missing-tag'], does: 'staff accounts' },
    { tour: 'nav-settings', label: 'Settings' }
  ]
}

/** A map larger than MAX_PLACES, so only the places that fit the goal are listed. */
function bigMap(): AppKnowledge {
  const topics = ['invoice', 'customer', 'report', 'webhook', 'schedule', 'export', 'kullanıcı', 'ödeme']
  const places: AppPlace[] = []
  for (let i = 0; i < MAX_PLACES + 20; i++) {
    const topic = topics[i % topics.length]
    places.push({
      tour: `p-${i}`,
      label: `${topic[0].toUpperCase()}${topic.slice(1)} ${i}`,
      ...(i % 3 === 0 ? { route: `/area/${i}` } : {}),
      ...(i % 5 === 0 ? { open: [`p-${(i + 7) % (MAX_PLACES + 20)}`, `p-${i + 1}`] } : {}),
      ...(i % 2 === 0 ? { does: `manage ${topic} items number ${i}` } : {})
    })
  }
  return { app: { name: 'Big', description: 'Many pages.' }, places }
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

const longText = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')

interface TourCase { name: string; knowledge: AppKnowledge | null; request: TourNextRequest; maxPlaces?: number }

function tourCases(): TourCase[] {
  const history = Array.from({ length: 15 }, (_, i) => ({
    target: i % 4 === 0 ? null : `t${i}`,
    text: `Step ${i}   with\tspace`,
    outcome: (['done', 'offtrack', 'skipped', 'timeout', null] as const)[i % 5]
  }))
  return [
    { name: 'bare', knowledge: null, request: { tourId: 't', goal: 'add a contact', mode: 'tagged', screen: screen(), steps: [] } },
    {
      name: 'full',
      knowledge: acme,
      request: {
        tourId: 't', goal: '  How do I create a\n contact?  ', mode: 'untagged', locale: 'en-GB', hint: 'Use the  sidebar.',
        screen: screen({
          route: '/c?x="1"', title: 'Acme "home"', state: 'BLOCKING dialog: Unsaved changes. headings: Contacts',
          unmet: ['Name is required', '   ', 'Email   is required'],
          elements: [
            { id: 'e1', role: 'button', label: 'New', tour: 'contact-new' },
            { id: 'e1', role: 'x', label: 'dup' },
            { id: 'e-very-long-id', role: 'button', label: 'Too long id' },
            { id: '', role: 'button', label: 'No id' },
            { id: 'e2', role: '', label: 'Name (empty)' },
            { id: 'e3', role: 'input:text', label: `Note ${'x'.repeat(100)}`, tour: 'n'.repeat(70) }
          ]
        }),
        steps: history,
        userData: { connections: ['order-api', 'billing api'], empty: [], teams: ['Sales'] }
      }
    },
    {
      name: 'turkish and astral',
      knowledge: acme,
      request: {
        tourId: 't', goal: 'Yeni KİŞİ ekle 😀 nasıl?', mode: 'tagged', locale: 'tr-TR-x-long-locale',
        screen: screen({ title: `${'é'.repeat(118)}😀😀`, state: `${'a'.repeat(799)}😀 tail` }),
        steps: [{ target: 'nav-contacts', text: `${'ö'.repeat(199)}😀`, outcome: 'done' }]
      }
    },
    {
      name: 'no matching goal, many goals',
      knowledge: acme,
      request: { tourId: 't', goal: 'change my password', mode: 'tagged', screen: screen({ elements: [] }), steps: [] }
    },
    {
      name: 'no matching goal, few goals',
      knowledge: { app: { name: 'Few', description: '' }, goals: acme.goals!.slice(0, 2) },
      request: { tourId: 't', goal: 'change my password', mode: 'tagged', screen: screen(), steps: [] }
    },
    {
      name: 'many elements and long data',
      knowledge: { app: { name: 'n'.repeat(100), description: longText(900) } },
      request: {
        tourId: 't', goal: longText(80), mode: 'tagged', hint: longText(90),
        screen: screen({
          unmet: Array.from({ length: 14 }, (_, i) => `need ${i}`),
          elements: Array.from({ length: 130 }, (_, i) => ({ id: `e${i}`, role: i % 7 === 0 ? 'menuitemcheckbox-long-role' : 'button', label: `Item ${i}`, tour: i % 2 ? `item-${i}` : null }))
        }),
        steps: [],
        userData: Object.fromEntries(Array.from({ length: 12 }, (_, k) => [`kind${k}`, Array.from({ length: 22 }, (_, j) => `name ${k}.${j}`)]))
      }
    },
    {
      name: 'big map',
      knowledge: bigMap(),
      request: { tourId: 't', goal: 'Send an invoice to a customer', mode: 'tagged', screen: screen(), steps: [] }
    },
    {
      name: 'big map, other language',
      knowledge: bigMap(),
      request: { tourId: 't', goal: 'Kullanıcı ödeme webhook', mode: 'tagged', screen: screen(), steps: [] }
    },
    {
      name: 'big map, every place',
      knowledge: bigMap(),
      maxPlaces: Number.POSITIVE_INFINITY,
      request: { tourId: 't', goal: 'anything', mode: 'tagged', screen: screen(), steps: [] }
    },
    {
      name: 'small maxPlaces',
      knowledge: acme,
      maxPlaces: 1,
      request: { tourId: 't', goal: 'staff users', mode: 'tagged', screen: screen(), steps: [] }
    }
  ]
}

const chatCases = () => [
  { name: 'no knowledge', knowledge: null, allowTours: true, question: '' },
  { name: 'no tours', knowledge: acme, allowTours: false, question: 'where are users' },
  { name: 'app and places', knowledge: acme, allowTours: true, question: 'how do I add a contact' },
  { name: 'big map', knowledge: bigMap(), allowTours: true, question: 'export the report' },
  { name: 'app without places', knowledge: { app: { name: 'Tiny $1 {places}', description: 'Line one\nline two {name}' } }, allowTours: true, question: 'hi' }
]

const parseCases: Array<{ answer: string | null; ids: string[] }> = [
  { answer: '{"target":"e1","text":"Click Contacts","waitFor":"route","done":false}', ids: ['e1', 'e2'] },
  { answer: 'Sure! {"target":"e9","text":"Go","waitFor":"click"}', ids: ['e1', 'e2'] },
  { answer: '{"target":"e2","text":"x","waitFor":"dance"}', ids: ['e1', 'e2'] },
  { answer: '{"target":"e2","text":"All set","done":true}', ids: ['e1', 'e2'] },
  { answer: '', ids: ['e1'] },
  { answer: null, ids: ['e1'] },
  { answer: '   \n ', ids: ['e1'] },
  { answer: 'no json', ids: ['e1'] },
  { answer: '{"target":"e1"}', ids: ['e1'] },
  { answer: '{bad json}', ids: ['e1'] },
  { answer: '[{"target":"e1","text":"x"}]', ids: ['e1'] },
  { answer: '{"target":"e1","text":"   ","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":" e1 ","text":"  Trim me  ","waitFor":" INPUT ","done":false}', ids: ['e1'] },
  { answer: '{"target":"","text":"Read this","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":5,"text":"Number target","waitFor":"click","done":"true"}', ids: ['e1', '5'] },
  { answer: '{"target":"e1","text":"x","waitFor":"route","done":false} and later {"target":"e2","text":"Better","waitFor":"input","done":false}', ids: ['e1', 'e2'] },
  { answer: 'Thinking {about} it.\n{"target":"e2","text":"Click "Save" now","waitFor":"click","done":false}', ids: ['e2'] },
  { answer: '{"target":null,"text":"Line one\\nline \\"two\\" a\\/b","waitFor":"none","done":true}', ids: [] },
  { answer: 'pre {"target": "e1" , "text" : "He said "hi"\\nthere" , "waitFor" : "Click" , "done" : false } post', ids: ['e1'] },
  { answer: '{"target":"e1","text":"Mentions \\"target\\": oops","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":"e1","text":"x","waitFor":"click","done":false,"target":"e2"}', ids: ['e1', 'e2'] },
  { answer: '{"target":"e1","text":"' + 'long '.repeat(100) + '","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":"e1","text":"a\\u00e9\\ud83d\\ude00 b","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":"e1","text":"NaN","waitFor":"click","done":NaN}', ids: ['e1'] },
  { answer: '{"target":"e1","text":"tab\there","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '}{"target":"e1","text":"after a brace","waitFor":"click","done":false}', ids: ['e1'] },
  { answer: '{"target":"e1","text":"cut off', ids: ['e1'] },
  { answer: '{"target":"e1","text":"ok","waitFor":"click","done":false}\u00a0', ids: ['e1'] },
  { answer: '42', ids: ['e1'] },
  { answer: '{"a":{"target":"e1","text":"nested","waitFor":"click","done":false}}', ids: ['e1'] }
]

export function buildGolden() {
  return {
    $comment: 'Written by packages/protocol/scripts/export-prompts.ts: inputs and what @klavoz/protocol makes of them. Do not edit by hand.',
    tour: tourCases().map(c => ({
      name: c.name,
      knowledge: c.knowledge,
      request: c.request,
      // JSON has no Infinity: -1 stands for every place.
      maxPlaces: c.maxPlaces === undefined ? null : Number.isFinite(c.maxPlaces) ? c.maxPlaces : -1,
      system: tourInstructions(c.knowledge, c.request.goal, c.maxPlaces),
      prompt: tourInput(c.request, c.knowledge)
    })),
    chat: chatCases().map(c => ({ ...c, system: chatInstructions(c.knowledge, c.allowTours, c.question) })),
    parse: parseCases.map(c => ({ ...c, result: parseStep(c.answer, new Set(c.ids)) }))
  }
}

/** The text of a file as the script writes it. */
export const asFile = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
