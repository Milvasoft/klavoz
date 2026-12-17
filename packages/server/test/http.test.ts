import { describe, expect, it } from 'vitest'
import { createKlavozServer } from '../src/index.js'
import { get, post, silent, tourRequest } from './helpers.js'

describe('auth', () => {
  const s = createKlavozServer({ providers: { mock: true }, logger: silent, keys: { public: ['pk_1'], admin: ['ak_1'] } })

  it('needs a key', async () => {
    const res = await s.fetch(get('/v1/config'))
    expect(res.status).toBe(401)
    expect(await res.json()).toHaveProperty('error')
    expect((await s.fetch(get('/v1/config', { authorization: 'Bearer wrong' }))).status).toBe(401)
    expect((await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'hi' }] }))).status).toBe(401)
    expect((await s.fetch(get('/health'))).status).toBe(200)
  })

  it('lets a public key use config and tours but not stats', async () => {
    const auth = { authorization: 'Bearer pk_1' }
    expect((await s.fetch(get('/v1/config', auth))).status).toBe(200)
    expect((await s.fetch(post('/v1/tour/next', tourRequest(), auth))).status).toBe(200)
    expect((await s.fetch(get('/v1/tour/stats', auth))).status).toBe(403)
    expect((await s.fetch(get('/v1/tour/stats'))).status).toBe(401)
  })

  it('accepts the key as a query parameter (for sendBeacon)', async () => {
    const res = await s.fetch(new Request('http://test/v1/tour/finish?key=pk_1', {
      method: 'POST',
      body: JSON.stringify({ tourId: 'x', mode: 'tagged', outcome: 'closed', goalReached: false, steps: 1 })
    }))
    expect(res.status).toBe(200)
  })

  it('lets an admin key read stats', async () => {
    const res = await s.fetch(get('/v1/tour/stats', { authorization: 'Bearer ak_1' }))
    expect(res.status).toBe(200)
    expect(Array.isArray(await res.json())).toBe(true)
  })
})

describe('CORS', () => {
  it('answers a preflight with any origin by default', async () => {
    const s = createKlavozServer({ providers: { mock: true }, logger: silent })
    const res = await s.fetch(new Request('http://test/v1/tour/next', {
      method: 'OPTIONS',
      headers: { origin: 'https://app.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' }
    }))
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-headers')).toMatch(/Authorization/)
    expect(res.headers.get('access-control-allow-headers')).toMatch(/Content-Type/)
    expect(res.headers.get('access-control-allow-methods')).toMatch(/POST/)
  })

  it('echoes an allowed origin and refuses others', async () => {
    const s = createKlavozServer({ providers: { mock: true }, logger: silent, allowedOrigins: ['https://app.example'] })
    const ok = await s.fetch(new Request('http://test/v1/config', { method: 'OPTIONS', headers: { origin: 'https://app.example' } }))
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example')
    const config = await s.fetch(get('/v1/config', { origin: 'https://app.example' }))
    expect(config.headers.get('access-control-allow-origin')).toBe('https://app.example')
    expect(config.headers.get('vary')).toBe('Origin')

    const bad = await s.fetch(new Request('http://test/v1/config', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }))
    expect(bad.status).toBe(403)
    expect(bad.headers.get('access-control-allow-origin')).toBeNull()
    expect((await s.fetch(get('/v1/config', { origin: 'https://evil.example' }))).status).toBe(403)
    // Server-to-server calls have no Origin.
    expect((await s.fetch(get('/v1/config'))).status).toBe(200)
  })
})
