import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createCloud } from '../src/cloud.js'
import type { CloudOptions } from '../src/cloud.js'
import { decrypt, encrypt, hashKey, secretKey } from '../src/crypto.js'
import { FileProjectStore } from '../src/store.js'
import type { Project } from '../src/store.js'
import { projectProviders } from '../src/tenants.js'

const silent = { info: () => undefined, warn: () => undefined }
const OPERATOR = 'op_test_token_0123456789abcdef'
const SECRET = randomBytes(32)

function cloud(over: Partial<CloudOptions> = {}) {
  const store = new FileProjectStore()
  const c = createCloud({
    store,
    providers: { mock: true },
    catalog: [{ id: 'mock/mock', label: 'Mock', provider: 'mock', price: { input: 1, output: 5 } }],
    secretKey: SECRET,
    operatorToken: OPERATOR,
    logger: silent,
    publicUrl: 'https://cloud.test',
    ...over
  })
  return { c, store }
}

const at = (path: string, init: RequestInit & { key?: string } = {}) => {
  const { key, ...rest } = init
  const headers = new Headers(rest.headers)
  if (key) headers.set('authorization', `Bearer ${key}`)
  if (rest.body) headers.set('content-type', 'application/json')
  return new Request(`http://cloud.test${path}`, { ...rest, headers })
}
const api = (path: string, key: string, method = 'GET', body?: unknown) =>
  at(`/api${path}`, { key, method, body: body === undefined ? undefined : JSON.stringify(body) })

const step = {
  tourId: 't1', goal: 'How do I create a contact?', mode: 'tagged', steps: [],
  screen: { route: '/', title: 'Home', state: '', unmet: [], elements: [{ id: 'e1', role: 'link', label: 'Contacts', tour: 'nav-contacts' }] }
}

async function newProject(c: ReturnType<typeof cloud>['c'], body: Record<string, unknown> = {}) {
  const res = await c.fetch(api('/projects', OPERATOR, 'POST', { name: 'Acme', allowedOrigins: ['https://app.acme.test'], ...body }))
  expect(res.status).toBe(201)
  return await res.json() as { project: Project & { effectiveQuota: Record<string, number> }; adminKey: string; snippet: { html: string; server: string } }
}

describe('tenant routing', () => {
  it('routes /p/<id>/v1 to the project and answers a tour step', async () => {
    const { c } = cloud()
    const { project } = await newProject(c, { app: { name: 'Acme CRM', description: 'Contacts and deals' } })
    const config = await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey }))
    expect(config.status).toBe(200)
    expect((await config.json()).app).toEqual({ name: 'Acme CRM' })

    const res = await c.fetch(at(`/p/${project.id}/v1/tour/next`, { key: project.publicKey, method: 'POST', body: JSON.stringify(step) }))
    expect(res.status).toBe(200)
    expect((await res.json()).target).toBeTruthy()
  })

  it('keeps projects apart: one project\'s key does not open another', async () => {
    const { c } = cloud()
    const a = (await newProject(c)).project
    const b = (await newProject(c, { name: 'Beta' })).project
    expect((await c.fetch(at(`/p/${b.id}/v1/config`, { key: a.publicKey }))).status).toBe(401)
    expect((await c.fetch(at('/p/nope/v1/config', { key: a.publicKey }))).status).toBe(404)
  })

  it('checks the origin per project', async () => {
    const { c } = cloud()
    const { project } = await newProject(c)
    const ok = await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey, headers: { origin: 'https://app.acme.test' } }))
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.acme.test')
    expect((await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey, headers: { origin: 'https://evil.test' } }))).status).toBe(403)
  })

  it('rebuilds the instance when the project changes', async () => {
    const { c } = cloud()
    const { project, adminKey } = await newProject(c)
    await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey }))
    const first = c.tenants.peek(project.id)
    await c.fetch(api(`/projects/${project.id}`, adminKey, 'PATCH', { app: { name: 'Renamed', description: '' } }))
    const config = await (await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey }))).json()
    expect(config.app.name).toBe('Renamed')
    expect(c.tenants.peek(project.id)).not.toBe(first)
  })
})

describe('key resolution', () => {
  it('finds the project from its public key on /v1', async () => {
    const { c } = cloud()
    const { project } = await newProject(c, { app: { name: 'By key', description: '' } })
    const res = await c.fetch(at('/v1/config', { key: project.publicKey }))
    expect(res.status).toBe(200)
    expect((await res.json()).app.name).toBe('By key')
    // sendBeacon sends the key in the address.
    const fin = await c.fetch(at(`/v1/tour/finish?key=${project.publicKey}`, { method: 'POST', body: JSON.stringify({ tourId: 't', mode: 'tagged', outcome: 'closed', goalReached: false, steps: 1 }) }))
    expect(fin.status).toBe(200)
  })

  it('refuses a missing or unknown key', async () => {
    const { c } = cloud()
    await newProject(c)
    expect((await c.fetch(at('/v1/config'))).status).toBe(401)
    expect((await c.fetch(at('/v1/config', { key: 'pk_unknown' }))).status).toBe(404)
  })

  it('answers a preflight for an origin some project allows', async () => {
    const { c } = cloud()
    await newProject(c)
    const ok = await c.fetch(at('/v1/tour/next', { method: 'OPTIONS', headers: { origin: 'https://app.acme.test' } }))
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/Authorization/)
    expect((await c.fetch(at('/v1/tour/next', { method: 'OPTIONS', headers: { origin: 'https://evil.test' } }))).status).toBe(403)
  })

  it('stops working with a rotated public key', async () => {
    const { c } = cloud()
    const { project, adminKey } = await newProject(c)
    const rotated = await (await c.fetch(api(`/projects/${project.id}/rotate`, adminKey, 'POST', { key: 'public' }))).json()
    expect(rotated.publicKey).not.toBe(project.publicKey)
    expect((await c.fetch(at('/v1/config', { key: project.publicKey }))).status).toBe(404)
    expect((await c.fetch(at('/v1/config', { key: rotated.publicKey }))).status).toBe(200)
  })
})

describe('quota', () => {
  it('meters steps, tokens and cost, and stops with 402 when the steps are used up', async () => {
    const { c } = cloud()
    const { project, adminKey } = await newProject(c)
    await c.fetch(api(`/projects/${project.id}`, OPERATOR, 'PATCH', { quota: { steps: 2 } }))
    const next = () => c.fetch(at(`/p/${project.id}/v1/tour/next`, { key: project.publicKey, method: 'POST', body: JSON.stringify(step), headers: { origin: 'https://app.acme.test' } }))
    expect((await next()).status).toBe(200)
    expect((await next()).status).toBe(200)
    const stopped = await next()
    expect(stopped.status).toBe(402)
    expect(stopped.headers.get('access-control-allow-origin')).toBe('https://app.acme.test')
    expect(Number(stopped.headers.get('retry-after'))).toBeGreaterThan(0)
    const body = await stopped.json()
    expect(body.code).toBe('quota_exceeded')
    expect(body.error).toMatch(/tour steps 2 of 2/)

    const usage = await (await c.fetch(api(`/projects/${project.id}/usage`, adminKey))).json()
    expect(usage.usage.steps).toBe(2)
    expect(usage.usage.inputTokens).toBeGreaterThan(0)
    expect(usage.usage.cloudCost).toBeGreaterThan(0)
    expect(usage.quota.steps).toBe(2)
    // The config still answers: only model requests are stopped.
    expect((await c.fetch(at(`/p/${project.id}/v1/config`, { key: project.publicKey }))).status).toBe(200)
  })

  it('stops on the USD quota, which own keys do not count toward', async () => {
    const { c, store } = cloud()
    const { project } = await newProject(c)
    await c.fetch(api(`/projects/${project.id}`, OPERATOR, 'PATCH', { quota: { usd: 0.5, steps: 0 } }))
    const month = new Date().toISOString().slice(0, 7)
    await store.addUsage(project.id, month, { cost: 3, cloudCost: 0.5 })
    const res = await c.fetch(at(`/p/${project.id}/v1/chat`, { key: project.publicKey, method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }))
    expect(res.status).toBe(402)
    expect((await res.json()).error).toMatch(/model cost/)
  })

  it('tells the billing hook', async () => {
    const reached: string[] = []
    const used: number[] = []
    const { c } = cloud({ billing: { quotaReached: id => { reached.push(id) }, usage: (_id, _e, _m, totals) => { used.push(totals.steps) } } })
    const { project } = await newProject(c)
    await c.fetch(api(`/projects/${project.id}`, OPERATOR, 'PATCH', { quota: { steps: 1 } }))
    const next = () => c.fetch(at(`/p/${project.id}/v1/tour/next`, { key: project.publicKey, method: 'POST', body: JSON.stringify(step) }))
    await next()
    expect((await next()).status).toBe(402)
    expect(used).toEqual([1])
    expect(reached).toEqual([project.id])
  })
})

describe('BYOK', () => {
  it('encrypts and decrypts a key, bound to its project', () => {
    const key = secretKey(SECRET.toString('hex'))!
    const sealed = encrypt(key, 'sk-ant-secret', 'p1:anthropic')
    expect(sealed).not.toContain('sk-ant')
    expect(decrypt(key, sealed, 'p1:anthropic')).toBe('sk-ant-secret')
    expect(() => decrypt(key, sealed, 'p2:anthropic')).toThrow()
    expect(() => decrypt(randomBytes(32), sealed, 'p1:anthropic')).toThrow()
    expect(() => secretKey('short')).toThrow()
  })

  it('stores a project\'s own key sealed, shows only its end, and runs with it', async () => {
    const { c, store } = cloud()
    const { project, adminKey } = await newProject(c)
    const res = await c.fetch(api(`/projects/${project.id}/byok/anthropic`, adminKey, 'PUT', { apiKey: 'sk-ant-own-1234' }))
    expect(res.status).toBe(200)
    const shown = await res.json()
    expect(shown.byok).toEqual({ anthropic: '…1234' })
    expect(JSON.stringify(shown)).not.toContain('sk-ant-own')
    const saved = (await store.get(project.id))!
    expect(saved.byok!.anthropic.sealed).not.toContain('sk-ant-own')
    const providers = projectProviders(saved, { providers: { mock: true }, secretKey: SECRET }, () => undefined)
    expect(providers.anthropic?.apiKey).toBe('sk-ant-own-1234')

    await c.fetch(api(`/projects/${project.id}/byok/anthropic`, adminKey, 'DELETE'))
    expect((await store.get(project.id))!.byok).toBeUndefined()
  })

  it('refuses own keys without a secret key', async () => {
    const { c } = cloud({ secretKey: null })
    const { project, adminKey } = await newProject(c)
    expect((await c.fetch(api(`/projects/${project.id}/byok/anthropic`, adminKey, 'PUT', { apiKey: 'x' }))).status).toBe(501)
  })
})

describe('console API auth', () => {
  it('needs a token', async () => {
    const { c } = cloud()
    expect((await c.fetch(at('/api/projects'))).status).toBe(401)
    expect((await c.fetch(api('/projects', 'wrong'))).status).toBe(401)
    expect((await c.fetch(api('/me', OPERATOR))).status).toBe(200)
  })

  it('lets an owner see and change only their project, and not its plan', async () => {
    const { c, store } = cloud()
    const a = await newProject(c)
    const b = await newProject(c, { name: 'Beta' })
    expect(await (await c.fetch(api('/me', a.adminKey))).json()).toEqual({ role: 'owner', projectId: a.project.id })

    const list = await (await c.fetch(api('/projects', a.adminKey))).json()
    expect(list.map((p: Project) => p.id)).toEqual([a.project.id])
    expect((await c.fetch(api(`/projects/${b.project.id}`, a.adminKey))).status).toBe(404)
    expect((await c.fetch(api('/projects', a.adminKey, 'POST', { name: 'x' }))).status).toBe(403)
    expect((await c.fetch(api(`/projects/${a.project.id}`, a.adminKey, 'PATCH', { plan: 'business' }))).status).toBe(403)
    expect((await c.fetch(api(`/projects/${a.project.id}`, a.adminKey, 'PATCH', { quota: { steps: 1e9 } }))).status).toBe(403)
    expect((await c.fetch(api(`/projects/${a.project.id}`, a.adminKey, 'DELETE'))).status).toBe(403)
    expect((await c.fetch(api(`/projects/${a.project.id}`, a.adminKey, 'PATCH', { allowedOrigins: ['https://x.test'] }))).status).toBe(200)

    // The admin key is kept only as its hash, and never shown again.
    const saved = (await store.get(a.project.id))!
    expect(saved.adminKeyHash).toBe(hashKey(a.adminKey))
    expect(JSON.stringify(list)).not.toContain(a.adminKey)
    expect(JSON.stringify(list)).not.toContain('adminKeyHash')
  })

  it('stops an old admin key after rotation', async () => {
    const { c } = cloud()
    const { project, adminKey } = await newProject(c)
    const { adminKey: fresh } = await (await c.fetch(api(`/projects/${project.id}/rotate`, adminKey, 'POST', { key: 'admin' }))).json()
    expect((await c.fetch(api('/me', adminKey))).status).toBe(401)
    expect((await c.fetch(api('/me', fresh))).status).toBe(200)
  })

  it('validates origins and models', async () => {
    const { c } = cloud()
    const { project } = await newProject(c)
    expect((await c.fetch(api(`/projects/${project.id}`, OPERATOR, 'PATCH', { allowedOrigins: ['https://a.test/path'] }))).status).toBe(400)
    expect((await c.fetch(api(`/projects/${project.id}`, OPERATOR, 'PATCH', { models: { chat: 'openai/gpt-x' } }))).status).toBe(400)
  })

  it('checks and saves a map', async () => {
    const { c } = cloud()
    const { project, adminKey } = await newProject(c)
    const bad = await c.fetch(api(`/projects/${project.id}/map`, adminKey, 'PUT', { places: [{ tour: 'a', label: 'A', open: ['missing'] }] }))
    expect(bad.status).toBe(400)
    expect((await bad.json()).errors).toEqual(['a: opens through "missing", which is not in the map'])
    const unreadable = await (await c.fetch(api(`/projects/${project.id}/map/check`, adminKey, 'POST', { places: [{ label: 'x' }] }))).json()
    expect(unreadable.ok).toBe(false)

    const ok = await c.fetch(api(`/projects/${project.id}/map`, adminKey, 'PUT', [{ tour: 'nav-a', label: 'A', does: 'x' }, { tour: 'b', label: 'B', open: ['nav-a'] }]))
    expect(ok.status).toBe(200)
    expect((await ok.json()).warnings).toHaveLength(1)
    expect((await (await c.fetch(api(`/projects/${project.id}/map`, adminKey))).json()).places).toHaveLength(2)
  })

  it('gives the install snippet', async () => {
    const { c } = cloud()
    const { project, adminKey, snippet } = await newProject(c)
    expect(snippet.html).toBe(`<script src="https://cloud.test/sdk/klavoz.iife.js" data-server="https://cloud.test/p/${project.id}" data-key="${project.publicKey}" data-launcher></script>`)
    expect((await (await c.fetch(api(`/projects/${project.id}/snippet`, adminKey))).json()).server).toBe(`https://cloud.test/p/${project.id}`)
  })
})

describe('files', () => {
  it('serves the console with a strict CSP, and the SDK', async () => {
    const { c } = cloud()
    const page = await c.fetch(at('/'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self'/)
    expect((await c.fetch(at('/../package.json'))).status).toBe(404)
    const sdk = await c.fetch(at('/sdk/klavoz.iife.js'))
    expect(sdk.status).toBe(200)
    expect(await sdk.text()).toContain('Klavoz')
  })
})
