import type { ModelOption } from '@klavoz/protocol'
import type { KlavozLogger, LimitOptions, ProviderOptions, RequestInfo, StoreOptions, UsageEvent } from '@klavoz/server'
import { consoleApi } from './api.js'
import { emptyUsage, monthOf, nextMonth, overQuota, quotaOf } from './plans.js'
import type { BillingHook } from './plans.js'
import { staticFile } from './static.js'
import type { Project, ProjectStore } from './store.js'
import { Tenants, ownKey } from './tenants.js'

export interface CloudOptions {
  store: ProjectStore
  /** Cloud's own provider keys. */
  providers: ProviderOptions
  /** The models projects may choose; a price makes the USD quota count them. */
  catalog: ModelOption[]
  /** Encrypts the projects' own provider keys; without it BYOK is refused. */
  secretKey?: Buffer | null
  /** The operator's console token; without it only project owners can sign in. */
  operatorToken?: string
  /** Cloud's address as browsers reach it, for the install snippet, such as https://cloud.klavoz.com. Default: the request's. */
  publicUrl?: string
  billing?: BillingHook
  storeFor?: (projectId: string) => StoreOptions | undefined
  limits?: LimitOptions | false
  trustProxy?: boolean | number
  logger?: KlavozLogger
  /** The console's files; default the console folder next to src and dist. */
  consoleDir?: string
  /** The script tag build of the browser SDK (klavoz.iife.js). */
  sdkFile?: string
  now?: () => number
}

export interface Cloud {
  fetch(request: Request, info?: RequestInfo): Promise<Response>
  flush(): Promise<void>
  tenants: Tenants
}

const METERED = new Set(['/v1/tour/next', '/v1/chat'])

export function createCloud(options: CloudOptions): Cloud {
  const logger = options.logger ?? { info: (m: string) => console.log(m), warn: (m: string) => console.warn(m) }
  const now = options.now ?? Date.now
  const store = options.store
  const billing = options.billing ?? {}

  const call = (what: string, run: () => void | Promise<void>) => {
    try {
      void Promise.resolve(run()).catch(e => logger.warn(`Billing ${what} failed: ${message(e)}`))
    } catch (e) { logger.warn(`Billing ${what} failed: ${message(e)}`) }
  }

  // Metering is written after the answer; quota checks wait for the writes before them, so a burst cannot overtake them.
  const pending = new Map<string, Promise<unknown>>()
  function meter(project: Project, usage: UsageEvent) {
    const month = monthOf(now())
    const cost = usage.cost ?? 0
    const write = store.addUsage(project.id, month, {
      steps: usage.kind === 'tour-step' ? 1 : 0,
      replayedSteps: usage.kind === 'tour-step' && usage.replayed ? 1 : 0,
      chats: usage.kind === 'chat' ? 1 : 0,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      cost,
      cloudCost: ownKey(project, usage.model) ? 0 : cost
    }).then(totals => {
      if (billing.usage) call('usage', () => billing.usage!(project.id, usage, month, totals))
    }).catch(e => logger.warn(`[${project.id}] usage could not be written: ${message(e)}`))
    pending.set(project.id, write)
    void write.finally(() => { if (pending.get(project.id) === write) pending.delete(project.id) })
  }

  const tenants = new Tenants({
    providers: options.providers,
    catalog: options.catalog,
    secretKey: options.secretKey ?? null,
    storeFor: options.storeFor,
    limits: options.limits,
    trustProxy: options.trustProxy,
    logger,
    onUsage: meter
  })

  const api = consoleApi({ ...options, store, tenants, logger, now, billing })

  /** CORS headers for an answer Cloud writes itself, for a project. */
  function cors(request: Request, project: Project | null): Record<string, string> {
    const origin = request.headers.get('origin')
    if (!project || !origin) return {}
    if (project.allowedOrigins.includes('*')) return { 'access-control-allow-origin': '*' }
    return project.allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : { vary: 'Origin' }
  }

  /** A browser asks before sending the key; any project that lists the origin lets it through. The real request is checked by the project. */
  async function preflight(request: Request): Promise<Response> {
    const origin = request.headers.get('origin')
    const projects = origin ? await store.list() : []
    const ok = !origin || projects.some(p => !p.disabled && (p.allowedOrigins.includes('*') || p.allowedOrigins.includes(origin)))
    if (!ok) return new Response(null, { status: 403, headers: { vary: 'Origin' } })
    return new Response(null, {
      status: 204,
      headers: {
        ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'Authorization, Content-Type',
        'access-control-max-age': '86400'
      }
    })
  }

  async function forward(request: Request, project: Project | null, path: string, url: URL, info?: RequestInfo): Promise<Response> {
    if (!project) return json(404, { error: 'No such Klavoz Cloud project. Check the server address and the key.' }, cors(request, project))
    if (project.disabled) return json(403, { error: 'This Klavoz Cloud project is stopped. Its owner can reach Klavoz Cloud support.' }, cors(request, project))

    const method = request.method.toUpperCase()
    if (METERED.has(path) && method === 'POST' && keyOf(request, url) === project.publicKey) {
      await pending.get(project.id)
      const month = monthOf(now())
      const usage = await store.usage(project.id, month).catch(() => emptyUsage())
      const quota = quotaOf(project.plan, project.quota)
      const over = overQuota(path === '/v1/chat' ? 'chat' : 'tour-step', usage, quota)
      if (over) {
        if (billing.quotaReached) call('quotaReached', () => billing.quotaReached!(project.id, month, usage, quota))
        const renews = nextMonth(now())
        logger.warn(`[${project.id}] stopped: the monthly quota is used up (${over})`)
        return json(402, {
          error: `The monthly quota of this project is used up (${over}). It renews on ${renews.toISOString().slice(0, 10)}; the project owner can raise it in Klavoz Cloud.`,
          code: 'quota_exceeded'
        }, {
          ...cors(request, project),
          'retry-after': String(Math.max(1, Math.ceil((renews.getTime() - now()) / 1000))),
          'access-control-expose-headers': 'Retry-After'
        })
      }
    }

    const target = new URL(path + url.search, url.origin)
    const headers = new Headers(request.headers)
    headers.delete('content-length')
    const init: RequestInit = { method, headers, signal: request.signal }
    if (method !== 'GET' && method !== 'HEAD') init.body = await request.text()
    return tenants.server(project).fetch(new Request(target, init), info)
  }

  async function handle(request: Request, info?: RequestInfo): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    await store.ready

    if (path === '/health') return json(200, { ok: true })

    // /p/<project>/v1/...: the project from the address.
    const own = /^\/p\/([a-z0-9]+)(\/v1\/.*)$/i.exec(path)
    if (own) return forward(request, await store.get(own[1]), own[2], url, info)

    // /v1/...: the project from its public key.
    if (path.startsWith('/v1/')) {
      if (request.method.toUpperCase() === 'OPTIONS') return preflight(request)
      const key = keyOf(request, url)
      if (!key) return json(401, { error: 'A valid key is required (Authorization: Bearer <key>), or use the address /p/<project>.' }, { 'www-authenticate': 'Bearer' })
      return forward(request, await store.byPublicKey(key), path, url, info)
    }

    if (path === '/api' || path.startsWith('/api/')) return api(request, url, path)
    return staticFile(path, request, options)
  }

  return {
    async fetch(request, info) {
      try { return await handle(request, info) } catch (e) {
        logger.warn(`Klavoz Cloud: ${request.method} ${new URL(request.url).pathname} failed: ${message(e)}`)
        return json(500, { error: 'Internal error.' })
      }
    },
    async flush() {
      await Promise.all(pending.values())
      await tenants.flush()
      await store.flush()
    },
    tenants
  }
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })
}

/** The key a request carries, in the Authorization header or ?key= (sendBeacon). */
export function keyOf(request: Request, url: URL): string {
  const header = request.headers.get('authorization') ?? ''
  return /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : (url.searchParams.get('key') ?? '')
}

export const message = (e: unknown) => e instanceof Error ? e.message : String(e)
