import { describe, expect, it } from 'vitest'
import { createKlavozServer } from '../src/index.js'
import type { KlavozServerOptions } from '../src/index.js'
import { RateLimiter, clientOf, forwardedIp } from '../src/limits.js'

const quiet = { info() {}, warn() {} }
const server = (o: KlavozServerOptions) => createKlavozServer({ providers: { mock: true }, logger: quiet, ...o })
const chat = (headers: Record<string, string> = {}) => new Request('http://x/v1/chat', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] })
})
const status = async (r: Promise<Response>) => { const x = await r; await x.text(); return x.status }

it('does not take localhost for one client', () => {
  const l = new RateLimiter({ perMinute: 1, perDay: 1, perKeyPerDay: 3 }, () => 0)
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(l.take('k', ip)).toBeNull()
  expect(l.take('k', '::1')?.scope).toBe('key')
})

describe('RateLimiter', () => {
  it('stops a client for the minute, then lets it go on', () => {
    let now = 0
    const l = new RateLimiter({ perMinute: 2, perDay: 3, perKeyPerDay: 0 }, () => now)
    expect([l.take('k', '1.1.1.1'), l.take('k', '1.1.1.1')]).toEqual([null, null])
    expect(l.take('k', '1.1.1.1')).toEqual({ scope: 'minute', retryAfter: 60 })
    expect(l.take('k', '2.2.2.2')).toBeNull()
    now = 60_000
    expect(l.take('k', '1.1.1.1')).toBeNull()
    expect(l.take('k', '1.1.1.1')?.scope).toBe('day')
  })
  it('bounds a key across clients, and stopped requests do not use it up', () => {
    const l = new RateLimiter({ perMinute: 1, perDay: 0, perKeyPerDay: 2 }, () => 0)
    l.take('k', '1.1.1.1')
    for (let i = 0; i < 5; i++) expect(l.take('k', '1.1.1.1')?.scope).toBe('minute')
    expect(l.take('k', '2.2.2.2')).toBeNull()
    expect(l.take('k', '3.3.3.3')?.scope).toBe('key')
    expect(l.take('other', '3.3.3.3')).toBeNull()
  })
  it('keeps the key total when many addresses fill the table', () => {
    const l = new RateLimiter({ perMinute: 5, perDay: 5, perKeyPerDay: 50 }, () => 0, 10)
    let passed = 0
    for (let i = 0; i < 200; i++) if (!l.take('k', `10.0.0.${i}`)) passed++
    expect(passed).toBe(50)
  })
  it('refuses a limit that is not a number', () => {
    expect(() => new RateLimiter({ perMinute: NaN })).toThrow(/perMinute/)
    expect(() => new RateLimiter({ perDay: '5' as unknown as number })).toThrow(/perDay/)
  })
})

describe('client address', () => {
  it('groups IPv6 by /64 and unwraps mapped IPv4', () => {
    expect(clientOf('2001:db8:1:2:aaaa::1')).toBe(clientOf('2001:0db8:1:2:bbbb:c:d:e'))
    expect(clientOf('2001:db8:1:3::1')).not.toBe(clientOf('2001:db8:1:2::1'))
    expect(clientOf('::ffff:10.0.0.1')).toBe('10.0.0.1')
  })
  it('reads X-Forwarded-For from the right', () => {
    expect(forwardedIp('6.6.6.6, 1.1.1.1', 1)).toBe('1.1.1.1')
    expect(forwardedIp('6.6.6.6, 1.1.1.1, 10.0.0.1', 2)).toBe('1.1.1.1')
    expect(forwardedIp(null, 1)).toBeNull()
  })
})

describe('limits over http', () => {
  it('answers 429 with Retry-After and CORS, and leaves config open', async () => {
    const s = server({ limits: { perMinute: 1 } })
    expect(await status(s.fetch(chat(), { ip: '1.1.1.1' }))).toBe(200)
    const r = await s.fetch(chat(), { ip: '1.1.1.1' })
    expect(r.status).toBe(429)
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(r.headers.get('access-control-allow-origin')).toBe('*')
    expect((await r.json()).error).toMatch(/too many/i)
    expect(await status(s.fetch(new Request('http://x/v1/config'), { ip: '1.1.1.1' }))).toBe(200)
  })
  it('a made-up X-Forwarded-For does not get around it', async () => {
    const s = server({ limits: { perMinute: 1 } })
    await status(s.fetch(chat({ 'x-forwarded-for': '5.5.5.5' }), { ip: '1.1.1.1' }))
    expect(await status(s.fetch(chat({ 'x-forwarded-for': '6.6.6.6' }), { ip: '1.1.1.1' }))).toBe(429)
    const p = server({ limits: { perMinute: 1 }, trustProxy: true })
    await status(p.fetch(chat({ 'x-forwarded-for': '5.5.5.5, 1.1.1.1' }), { ip: '10.0.0.1' }))
    expect(await status(p.fetch(chat({ 'x-forwarded-for': '6.6.6.6, 1.1.1.1' }), { ip: '10.0.0.1' }))).toBe(429)
    expect(await status(p.fetch(chat({ 'x-forwarded-for': '2.2.2.2' }), { ip: '10.0.0.1' }))).toBe(200)
  })
  it('does not limit admin keys, nor anything when off', async () => {
    const s = server({ limits: { perMinute: 1 }, keys: { public: ['pk'], admin: ['sk'] } })
    const as = (k: string) => status(s.fetch(chat({ authorization: `Bearer ${k}` }), { ip: '1.1.1.1' }))
    expect([await as('pk'), await as('pk'), await as('sk'), await as('sk')]).toEqual([200, 429, 200, 200])
    const off = server({ limits: false })
    for (let i = 0; i < 70; i++) expect(await status(off.fetch(chat(), { ip: '1.1.1.1' }))).toBe(200)
  })
  it('without an address only the key total applies', async () => {
    const s = server({ limits: { perMinute: 1, perKeyPerDay: 2 } })
    expect([await status(s.fetch(chat())), await status(s.fetch(chat())), await status(s.fetch(chat()))]).toEqual([200, 200, 429])
  })
})

describe('extension origin', () => {
  it('is let in only when listed', async () => {
    const from = (o: KlavozServerOptions) => status(server(o).fetch(chat({ origin: 'chrome-extension://abc' })))
    expect(await from({ allowedOrigins: ['https://app.acme.com'] })).toBe(403)
    expect(await from({ allowedOrigins: ['https://app.acme.com', 'chrome-extension://*'] })).toBe(200)
  })
})
