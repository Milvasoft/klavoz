import type { ChatEvent, TourNextRequest } from '@klavoz/protocol'

export const silent = { info: () => undefined, warn: () => undefined }

export const knowledge = {
  app: { name: 'Acme CRM', description: 'A small CRM: contacts, deals and tasks, from the sidebar.' },
  goals: [
    { id: 'create-contact', match: ['contact', 'kişi'], hint: 'Contacts in the sidebar, then New contact, fill Name, Save.', doneWhen: 'the state says contact-saved' }
  ]
}

export function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://test${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
}

export function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`http://test${path}`, { headers })
}

type ScreenOverride = Partial<TourNextRequest['screen']>

export function tourRequest(over: Omit<Partial<TourNextRequest>, 'screen'> & { screen?: ScreenOverride } = {}): TourNextRequest {
  const { screen, ...rest } = over
  return {
    tourId: 't1',
    goal: 'How do I create a contact?',
    mode: 'tagged',
    steps: [],
    ...rest,
    screen: {
      route: '/dashboard',
      title: 'Dashboard',
      state: '',
      unmet: [],
      elements: [
        { id: 'e1', role: 'link', label: 'Deals', tour: 'nav-deals' },
        { id: 'e2', role: 'link', label: 'Contacts', tour: 'nav-contacts' },
        { id: 'e3', role: 'button', label: 'Settings', tour: null }
      ],
      ...screen
    }
  }
}

export async function readEvents(response: Response): Promise<ChatEvent[]> {
  const text = await response.text()
  return text.split('\n\n').filter(b => b.startsWith('data: ')).map(b => JSON.parse(b.slice(6)) as ChatEvent)
}

/** A Response whose body arrives in the given pieces. */
export function sseResponse(pieces: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of pieces) controller.enqueue(encoder.encode(p))
      controller.close()
    }
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
