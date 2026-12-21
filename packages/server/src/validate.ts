import type { ChatMessage, ChatRequest, HandoffRequest, ScreenElement, StepHistory, StepOutcome, TourEndOutcome, TourFinishRequest, TourNextRequest } from '@klavoz/protocol'

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export const MAX_BODY = 256 * 1024
const MAX_CHAT_MESSAGES = 30
const MAX_MESSAGE_CHARS = 8 * 1024

/** Reads a JSON body of at most MAX_BODY bytes (any content type, so navigator.sendBeacon works). */
export async function readJson(request: Request, limit = MAX_BODY): Promise<unknown> {
  const length = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(length) && length > limit) throw new HttpError(413, `The body is larger than ${limit / 1024} KB.`)
  if (!request.body) throw new HttpError(400, 'A JSON body is required.')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      reader.cancel().catch(() => undefined)
      throw new HttpError(413, `The body is larger than ${limit / 1024} KB.`)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength }
  const text = new TextDecoder().decode(bytes)
  if (!text.trim()) throw new HttpError(400, 'A JSON body is required.')
  try { return JSON.parse(text) } catch { throw new HttpError(400, 'The body is not valid JSON.') }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string => typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : ''
const OUTCOMES: StepOutcome[] = ['done', 'offtrack', 'skipped', 'timeout']
const END_OUTCOMES: TourEndOutcome[] = ['done', 'closed', 'limit', 'error', 'restarted', 'goal']

function mode(v: unknown): 'tagged' | 'untagged' {
  if (v === undefined || v === null || v === '') return 'untagged'
  if (v === 'tagged' || v === 'untagged') return v
  throw new HttpError(400, 'mode must be tagged or untagged.')
}

export function userData(v: unknown): Record<string, string[]> | undefined {
  if (!isObject(v)) return undefined
  const out: Record<string, string[]> = {}
  for (const [kind, names] of Object.entries(v).slice(0, 20)) {
    if (!Array.isArray(names)) continue
    const list = names.filter(n => typeof n === 'string' && n.trim()).slice(0, 50).map(n => (n as string).slice(0, 120))
    if (list.length) out[kind.slice(0, 60)] = list
  }
  return Object.keys(out).length ? out : undefined
}

/** Server data first, then the browser's names not already listed. */
export function mergeUserData(server?: Record<string, string[]>, browser?: Record<string, string[]>): Record<string, string[]> | undefined {
  if (!server) return browser
  if (!browser) return server
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(server)) out[k] = [...v]
  for (const [k, v] of Object.entries(browser)) out[k] = [...new Set([...(out[k] ?? []), ...v])]
  return out
}

export function tourNextRequest(body: unknown): TourNextRequest {
  if (!isObject(body)) throw new HttpError(400, 'The body must be a JSON object.')
  const goal = str(body.goal, 4000).trim()
  if (!goal) throw new HttpError(400, 'goal is required.')
  if (!isObject(body.screen)) throw new HttpError(400, 'screen is required.')
  const s = body.screen
  const elements: ScreenElement[] = (Array.isArray(s.elements) ? s.elements : []).slice(0, 500).filter(isObject).map(e => ({
    id: str(e.id, 20),
    role: str(e.role, 40),
    label: str(e.label, 300),
    tour: typeof e.tour === 'string' ? e.tour.slice(0, 120) : null
  })).filter(e => e.id)
  const steps: StepHistory[] = (Array.isArray(body.steps) ? body.steps : []).slice(-50).filter(isObject).map(h => ({
    target: typeof h.target === 'string' ? h.target.slice(0, 120) : null,
    text: str(h.text, 600),
    outcome: OUTCOMES.includes(h.outcome as StepOutcome) ? h.outcome as StepOutcome : null
  }))
  const request: TourNextRequest = {
    tourId: str(body.tourId, 100),
    goal,
    mode: mode(body.mode),
    screen: {
      route: str(s.route, 1000),
      title: str(s.title, 300),
      state: str(s.state, 4000),
      unmet: (Array.isArray(s.unmet) ? s.unmet : []).filter((u): u is string => typeof u === 'string').slice(0, 20).map(u => u.slice(0, 300)),
      elements
    },
    steps
  }
  const data = userData(body.userData)
  if (data) request.userData = data
  if (typeof body.model === 'string' && body.model) request.model = body.model.slice(0, 200)
  if (typeof body.screenMs === 'number' && Number.isFinite(body.screenMs)) request.screenMs = Math.max(0, body.screenMs)
  if (typeof body.locale === 'string' && body.locale) request.locale = body.locale.slice(0, 20)
  if (typeof body.hint === 'string' && body.hint.trim()) request.hint = body.hint.slice(0, 1000)
  if (typeof body.version === 'string' && body.version.trim()) request.version = body.version.trim().slice(0, 100)
  return request
}

export function tourFinishRequest(body: unknown): TourFinishRequest {
  if (!isObject(body)) throw new HttpError(400, 'The body must be a JSON object.')
  const outcome = body.outcome as TourEndOutcome
  if (!END_OUTCOMES.includes(outcome)) throw new HttpError(400, `outcome must be one of ${END_OUTCOMES.join(', ')}.`)
  return {
    tourId: str(body.tourId, 100),
    mode: mode(body.mode),
    outcome,
    goalReached: body.goalReached === true,
    steps: typeof body.steps === 'number' && Number.isFinite(body.steps) ? Math.max(0, Math.floor(body.steps)) : 0,
    ...(typeof body.goal === 'string' && body.goal.trim() ? { goal: str(body.goal, 300) } : {}),
    ...(typeof body.route === 'string' ? { route: str(body.route, 300) } : {}),
    ...(typeof body.lastStep === 'string' && body.lastStep.trim() ? { lastStep: str(body.lastStep, 400) } : {})
  }
}

export function handoffRequest(body: unknown): HandoffRequest {
  if (!isObject(body)) throw new HttpError(400, 'The body must be a JSON object.')
  const goal = str(body.goal, 300).trim()
  const note = str(body.note, 2000).trim()
  if (!goal && !note) throw new HttpError(400, 'goal or note is required.')
  const outcome = body.outcome === 'open' ? 'open' : END_OUTCOMES.includes(body.outcome as TourEndOutcome) ? body.outcome as TourEndOutcome : 'open'
  const steps: StepHistory[] = (Array.isArray(body.steps) ? body.steps : []).filter(isObject).slice(-40).map(s => ({
    target: typeof s.target === 'string' ? s.target.slice(0, 120) : null,
    text: str(s.text, 400),
    outcome: OUTCOMES.includes(s.outcome as StepOutcome) ? s.outcome as StepOutcome : null
  }))
  const user: Record<string, string> = {}
  if (isObject(body.user)) for (const [k, v] of Object.entries(body.user).slice(0, 10)) if (typeof v === 'string' || typeof v === 'number') user[k.slice(0, 40)] = String(v).slice(0, 200)
  return {
    goal, route: str(body.route, 300), steps, outcome,
    ...(note ? { note } : {}),
    ...(Object.keys(user).length ? { user } : {}),
    ...(typeof body.tourId === 'string' ? { tourId: body.tourId.slice(0, 100) } : {}),
    ...(typeof body.version === 'string' ? { version: body.version.slice(0, 100) } : {})
  }
}

export function chatRequest(body: unknown): ChatRequest {
  if (!isObject(body)) throw new HttpError(400, 'The body must be a JSON object.')
  if (!Array.isArray(body.messages)) throw new HttpError(400, 'messages is required.')
  let messages: ChatMessage[] = body.messages.filter(isObject)
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role as ChatMessage['role'], content: (m.content as string).slice(0, MAX_MESSAGE_CHARS) }))
    .slice(-MAX_CHAT_MESSAGES)
  // Model APIs want the conversation to open with the user.
  const first = messages.findIndex(m => m.role === 'user')
  messages = first < 0 ? [] : messages.slice(first)
  if (!messages.length) throw new HttpError(400, 'messages needs at least one user message.')

  const request: ChatRequest = { messages }
  if (isObject(body.settings)) {
    const s = body.settings
    request.settings = {}
    if (typeof s.model === 'string' && s.model) request.settings.model = s.model.slice(0, 200)
    if (typeof s.temperature === 'number' && Number.isFinite(s.temperature)) request.settings.temperature = Math.min(1, Math.max(0, s.temperature))
    if (typeof s.maxTokens === 'number' && Number.isFinite(s.maxTokens)) request.settings.maxTokens = Math.min(4096, Math.max(1, Math.floor(s.maxTokens)))
  }
  if (typeof body.allowTours === 'boolean') request.allowTours = body.allowTours
  if (isObject(body.page)) request.page = { route: str(body.page.route, 1000), title: str(body.page.title, 300) }
  const data = userData(body.userData)
  if (data) request.userData = data
  if (typeof body.locale === 'string' && body.locale) request.locale = body.locale.slice(0, 20)
  return request
}
