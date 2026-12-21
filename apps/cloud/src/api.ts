import { parsePlaces } from '@klavoz/protocol'
import type { GoalHint, ModelOption } from '@klavoz/protocol'
import { checkMap } from '@klavoz/server'
import type { KlavozLogger } from '@klavoz/server'
import type { CloudOptions } from './cloud.js'
import { json, message } from './cloud.js'
import { encrypt, hashKey, hint, newId, newKey, sameSecret } from './crypto.js'
import { PLANS, cleanQuota, monthOf, quotaOf } from './plans.js'
import type { BillingHook } from './plans.js'
import type { Project, ProjectStore } from './store.js'
import { BYOK_PROVIDERS, Tenants, usableProviders } from './tenants.js'

type Who = { role: 'operator' } | { role: 'owner'; projectId: string }

interface ApiContext extends CloudOptions {
  store: ProjectStore
  tenants: Tenants
  logger: KlavozLogger
  now: () => number
  billing: BillingHook
}

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const MAX_BODY = 512 * 1024

/**
 * The console's JSON API under /api. The operator signs in with KLAVOZ_CLOUD_OPERATOR_TOKEN and sees every project; a
 * project's owner signs in with the project's admin key and sees that one. Both send it as Authorization: Bearer.
 */
export function consoleApi(ctx: ApiContext) {
  const { store, tenants, logger } = ctx

  async function who(request: Request): Promise<Who | null> {
    const header = request.headers.get('authorization') ?? ''
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : ''
    if (!token) return null
    if (ctx.operatorToken && sameSecret(token, ctx.operatorToken)) return { role: 'operator' }
    if (!token.startsWith('ak_')) return null
    const project = await store.byAdminKeyHash(hashKey(token))
    return project ? { role: 'owner', projectId: project.id } : null
  }

  const offered = (): ModelOption[] => {
    const usable = usableProviders(ctx.providers)
    return ctx.catalog.map(m => ({ ...m, ...(usable.has(m.provider) ? {} : { needsOwnKey: true }) }))
  }

  function view(p: Project) {
    const { adminKeyHash: _, byok, ...rest } = p
    return {
      ...rest,
      byok: Object.fromEntries(Object.entries(byok ?? {}).map(([name, v]) => [name, v.hint])),
      effectiveQuota: quotaOf(p.plan, p.quota)
    }
  }

  function baseUrl(request: Request, url: URL): string {
    if (ctx.publicUrl) return ctx.publicUrl.replace(/\/+$/, '')
    const proto = ctx.trustProxy ? request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() : null
    const host = ctx.trustProxy ? request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() : null
    return `${proto || url.protocol.replace(':', '')}://${host || url.host}`
  }

  function snippet(p: Project, base: string) {
    const name = p.knowledge.app.name
    return {
      html: `<script src="${base}/sdk/klavoz.iife.js" data-server="${base}/p/${p.id}" data-key="${p.publicKey}" data-launcher></script>`,
      npm: `import { createKlavoz } from 'klavoz'\n\nconst klavoz = createKlavoz({ server: '${base}/p/${p.id}', key: '${p.publicKey}' })\nklavoz.mountLauncher({ title: ${JSON.stringify(name)} })`,
      server: `${base}/p/${p.id}`,
      key: p.publicKey
    }
  }

  async function project(id: string, me: Who): Promise<Project> {
    if (me.role === 'owner' && me.projectId !== id) throw new ApiError(404, 'No such project.')
    const p = await store.get(id)
    if (!p) throw new ApiError(404, 'No such project.')
    return p
  }

  async function save(p: Project, before?: Project) {
    p.version = (before?.version ?? 0) + 1
    p.updatedAt = new Date(ctx.now()).toISOString()
    await store.save(p)
    if (before && before.plan !== p.plan && ctx.billing.planChanged) {
      try { await ctx.billing.planChanged(p.id, p.plan) } catch (e) { logger.warn(`Billing planChanged failed: ${message(e)}`) }
    }
  }

  function pickModel(id: unknown, what: string): string {
    if (typeof id !== 'string' || !ctx.catalog.some(m => m.id === id)) throw new ApiError(400, `${what}: choose one of the offered models (GET /api/models).`)
    return id
  }

  /** Changes from a PATCH body; the plan, quota and stop only for the operator. */
  function apply(p: Project, body: Record<string, unknown>, me: Who) {
    if (body.name !== undefined) p.name = text(body.name, 'name', 100, true)
    if (body.allowedOrigins !== undefined) p.allowedOrigins = origins(body.allowedOrigins)
    if (body.app !== undefined) {
      const app = obj(body.app, 'app')
      p.knowledge = { ...p.knowledge, app: { name: text(app.name, 'app.name', 100, true), description: text(app.description ?? '', 'app.description', 8000) } }
    }
    if (body.goals !== undefined) p.knowledge = { ...p.knowledge, goals: goals(body.goals) }
    if (body.models !== undefined) {
      const m = obj(body.models, 'models')
      p.models = { chat: pickModel(m.chat ?? p.models.chat, 'models.chat'), tour: pickModel(m.tour ?? p.models.tour, 'models.tour') }
    }
    const operatorOnly = ['plan', 'quota', 'disabled'].filter(k => body[k] !== undefined)
    if (operatorOnly.length && me.role !== 'operator') throw new ApiError(403, `Only the operator can change ${operatorOnly.join(', ')}.`)
    if (body.plan !== undefined) {
      if (typeof body.plan !== 'string' || !PLANS[body.plan]) throw new ApiError(400, `plan: one of ${Object.keys(PLANS).join(', ')}.`)
      p.plan = body.plan
    }
    if (body.quota !== undefined) p.quota = body.quota === null ? undefined : cleanQuota(body.quota)
    if (body.disabled !== undefined) p.disabled = body.disabled === true
  }

  function validateMap(value: unknown) {
    let places
    try { places = parsePlaces(value) } catch (e) { return { ok: false, places: [], errors: [message(e)], warnings: [] } }
    const { errors, warnings } = checkMap(places)
    return { ok: !errors.length, places, errors, warnings }
  }

  async function route(request: Request, url: URL, path: string): Promise<Response> {
    const method = request.method.toUpperCase()
    const me = await who(request)
    if (!me) return json(401, { error: 'Sign in with the operator token or the project\'s admin key.' }, { 'www-authenticate': 'Bearer' })
    const parts = path.split('/').slice(2) // after /api
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : await readBody(request))

    if (parts[0] === 'me' && method === 'GET') return json(200, me)
    if (parts[0] === 'models' && method === 'GET') {
      return json(200, { models: offered(), byokProviders: ctx.secretKey ? BYOK_PROVIDERS : [], plans: PLANS })
    }

    if (parts[0] !== 'projects') throw new ApiError(404, 'Not found.')
    const [, id, sub, arg] = parts

    if (!id) {
      if (method === 'GET') {
        const all = me.role === 'operator' ? await store.list() : [await project(me.projectId, me)]
        const month = monthOf(ctx.now())
        return json(200, await Promise.all(all.map(async p => ({ ...view(p), usage: await store.usage(p.id, month) }))))
      }
      if (method === 'POST') {
        if (me.role !== 'operator') throw new ApiError(403, 'Only the operator can create projects.')
        const b = await body()
        const name = text(b.name, 'name', 100, true)
        const first = ctx.catalog.find(m => usableProviders(ctx.providers).has(m.provider)) ?? ctx.catalog[0]
        if (!first) throw new ApiError(500, 'No model is offered; set KLAVOZ_CLOUD_MODELS or a provider key.')
        const adminKey = newKey('ak')
        const created = new Date(ctx.now()).toISOString()
        const p: Project = {
          id: newId(), name, plan: 'free', allowedOrigins: [], publicKey: newKey('pk'), adminKeyHash: hashKey(adminKey),
          knowledge: { app: { name, description: '' } }, models: { chat: first.id, tour: first.id },
          createdAt: created, updatedAt: created, version: 0
        }
        apply(p, b, me)
        await save(p)
        logger.info(`Project ${p.id} (${p.name}) created`)
        return json(201, { project: view(p), adminKey, snippet: snippet(p, baseUrl(request, url)) })
      }
      throw new ApiError(405, 'Use GET or POST.')
    }

    const p = await project(id, me)
    const before = { ...p }

    if (!sub) {
      if (method === 'GET') return json(200, view(p))
      if (method === 'PATCH') {
        const next = structuredClone(p)
        apply(next, await body(), me)
        await save(next, before)
        return json(200, view(next))
      }
      if (method === 'DELETE') {
        if (me.role !== 'operator') throw new ApiError(403, 'Only the operator can delete a project.')
        await tenants.drop(p.id)
        await store.remove(p.id)
        logger.info(`Project ${p.id} deleted`)
        return json(200, { ok: true })
      }
      throw new ApiError(405, 'Use GET, PATCH or DELETE.')
    }

    if (sub === 'rotate' && method === 'POST') {
      const which = (await body()).key
      const next = structuredClone(p)
      if (which === 'public') {
        next.publicKey = newKey('pk')
        await save(next, before)
        return json(200, { project: view(next), publicKey: next.publicKey, snippet: snippet(next, baseUrl(request, url)) })
      }
      if (which === 'admin') {
        const adminKey = newKey('ak')
        next.adminKeyHash = hashKey(adminKey)
        await save(next, before)
        return json(200, { project: view(next), adminKey })
      }
      throw new ApiError(400, 'key: "public" or "admin".')
    }

    if (sub === 'map') {
      if (method === 'GET') return json(200, { places: p.knowledge.places ?? [] })
      if (arg === 'check' && method === 'POST') return json(200, validateMap(await body()))
      if (!arg && method === 'PUT') {
        const result = validateMap(await body())
        if (!result.ok) return json(400, { error: 'The map has errors; nothing was saved.', ...result })
        const next = structuredClone(p)
        next.knowledge = { ...next.knowledge, places: result.places.length ? result.places : undefined }
        await save(next, before)
        return json(200, { ...result, project: view(next) })
      }
      throw new ApiError(405, 'GET the map, PUT a new one, or POST it to /map/check.')
    }

    if (sub === 'byok' && arg) {
      if (!BYOK_PROVIDERS.includes(arg)) throw new ApiError(400, `Own keys are taken for ${BYOK_PROVIDERS.join(', ')}.`)
      const next = structuredClone(p)
      if (method === 'PUT') {
        if (!ctx.secretKey) throw new ApiError(501, 'Own keys are off: the server has no KLAVOZ_CLOUD_SECRET_KEY.')
        const key = text((await body()).apiKey, 'apiKey', 500, true)
        next.byok = { ...next.byok, [arg]: { sealed: encrypt(ctx.secretKey, key, `${p.id}:${arg}`), hint: hint(key) } }
      } else if (method === 'DELETE') {
        const { [arg]: _, ...rest } = next.byok ?? {}
        next.byok = Object.keys(rest).length ? rest : undefined
      } else throw new ApiError(405, 'Use PUT or DELETE.')
      await save(next, before)
      return json(200, view(next))
    }

    if (sub === 'usage' && method === 'GET') {
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') ?? '') ? url.searchParams.get('month')! : monthOf(ctx.now())
      return json(200, {
        month,
        usage: await store.usage(p.id, month),
        quota: quotaOf(p.plan, p.quota),
        plan: p.plan,
        tours: tenants.peek(p.id)?.stats() ?? []
      })
    }

    if (sub === 'snippet' && method === 'GET') return json(200, snippet(p, baseUrl(request, url)))

    throw new ApiError(404, 'Not found.')
  }

  return async (request: Request, url: URL, path: string): Promise<Response> => {
    try { return await route(request, url, path) } catch (e) {
      if (e instanceof ApiError) return json(e.status, { error: e.message })
      throw e
    }
  }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (text.length > MAX_BODY) throw new ApiError(413, 'The body is too large.')
  if (!text.trim()) return {}
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new ApiError(400, 'The body is not JSON.') }
  if (Array.isArray(value)) return { places: value }
  if (!value || typeof value !== 'object') throw new ApiError(400, 'The body must be a JSON object.')
  return value as Record<string, unknown>
}

function obj(v: unknown, name: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, `${name} must be an object.`)
  return v as Record<string, unknown>
}

function text(v: unknown, name: string, max: number, required = false): string {
  if (typeof v !== 'string') throw new ApiError(400, `${name} must be text.`)
  const t = v.trim()
  if (required && !t) throw new ApiError(400, `${name} is required.`)
  if (t.length > max) throw new ApiError(400, `${name} is longer than ${max} characters.`)
  return t
}

function origins(v: unknown): string[] {
  if (!Array.isArray(v)) throw new ApiError(400, 'allowedOrigins must be a list.')
  const out = new Set<string>()
  for (const raw of v) {
    const o = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : ''
    if (o === '*' || o === 'chrome-extension://*') { out.add(o); continue }
    let u: URL | null = null
    try { u = new URL(o) } catch { /* below */ }
    if (!u || !['http:', 'https:', 'chrome-extension:'].includes(u.protocol) || u.origin !== o) {
      throw new ApiError(400, `"${String(raw)}" is not an origin; write it as https://app.example.com (no path).`)
    }
    out.add(o)
  }
  if (out.size > 50) throw new ApiError(400, 'At most 50 origins.')
  return [...out]
}

function goals(v: unknown): GoalHint[] {
  if (!Array.isArray(v)) throw new ApiError(400, 'goals must be a list.')
  if (v.length > 100) throw new ApiError(400, 'At most 100 goals.')
  return v.map((g, i) => {
    const o = obj(g, `goals[${i}]`)
    const match = o.match === undefined ? undefined : o.match
    if (match !== undefined && !(Array.isArray(match) && match.every(w => typeof w === 'string'))) throw new ApiError(400, `goals[${i}].match must be a list of words.`)
    return {
      id: text(o.id, `goals[${i}].id`, 80, true),
      hint: text(o.hint, `goals[${i}].hint`, 400, true),
      ...(match ? { match: (match as string[]).map(w => w.trim()).filter(Boolean).slice(0, 30) } : {}),
      ...(o.doneWhen ? { doneWhen: text(o.doneWhen, `goals[${i}].doneWhen`, 160) } : {})
    }
  })
}
