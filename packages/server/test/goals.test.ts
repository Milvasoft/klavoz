import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GoalReport, ServerConfig } from '@klavoz/protocol'
import { createKlavozServer } from '../src/index.js'
import { get, knowledge, post, silent } from './helpers.js'

const finish = (goal: string, over: Record<string, unknown> = {}) =>
  post('/v1/tour/finish', { tourId: `t-${Math.random()}`, mode: 'tagged', outcome: 'closed', goalReached: false, steps: 2, goal, route: '/deals', lastStep: 'Click New deal.', ...over })

describe('the report of asked questions', () => {
  it('counts questions, puts the most missed first and masks personal data', async () => {
    const s = createKlavozServer({ knowledge, providers: { mock: true }, logger: silent })
    await s.fetch(finish('How do I export deals?'))
    await s.fetch(finish('how do I  export deals?', { outcome: 'limit', route: '/settings' }))
    await s.fetch(finish('How do I export deals?', { outcome: 'goal', goalReached: true }))
    await s.fetch(finish('Add a contact', { outcome: 'goal', goalReached: true }))
    await s.fetch(finish('Mail ali@example.com the report'))
    // A restarted tour is replaced by the next one: not counted.
    await s.fetch(finish('Restarted one', { outcome: 'restarted' }))

    const res = await s.fetch(get('/v1/tour/goals'))
    expect(res.status).toBe(200)
    const report = await res.json() as GoalReport[]
    expect(report.map(r => r.goal)).toEqual(['How do I export deals?', 'Mail [email] the report', 'Add a contact'])
    expect(report[0]).toMatchObject({ asked: 3, reached: 1, missRate: 0.667, endings: { closed: 1, limit: 1, goal: 1 }, lastStep: 'Click New deal.' })
    expect(report[0].stoppedOn).toEqual([{ route: '/deals', times: 1 }, { route: '/settings', times: 1 }])

    const missed = await (await s.fetch(get('/v1/tour/goals?missed=1'))).json() as GoalReport[]
    expect(missed.map(r => r.goal)).not.toContain('Add a contact')
    expect((await s.goals({ limit: 1 })).length).toBe(1)
  })

  it('needs the admin key and can be turned off', async () => {
    const keyed = createKlavozServer({ providers: { mock: true }, logger: silent, keys: { public: ['pub'], admin: ['adm'] } })
    expect((await keyed.fetch(get('/v1/tour/goals', { authorization: 'Bearer pub' }))).status).toBe(403)
    expect((await keyed.fetch(get('/v1/tour/goals', { authorization: 'Bearer adm' }))).status).toBe(200)

    const off = createKlavozServer({ providers: { mock: true }, logger: silent, goalLog: false })
    await off.fetch(finish('Anything'))
    expect(await (await off.fetch(get('/v1/tour/goals'))).json()).toEqual([])
  })

  describe('in a file', () => {
    let dir = ''
    afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

    it('is kept across restarts', async () => {
      dir = mkdtempSync(join(tmpdir(), 'klavoz-goals-'))
      const file = join(dir, 'store.json')
      const a = createKlavozServer({ providers: { mock: true }, logger: silent, store: { file } })
      await a.fetch(finish('Export deals'))
      await a.flush()
      const b = createKlavozServer({ providers: { mock: true }, logger: silent, store: { file } })
      expect((await b.goals()).map(r => [r.goal, r.asked])).toEqual([['Export deals', 1]])
    })
  })
})

describe('handoff to support', () => {
  const body = { goal: 'Export deals', route: '/deals', outcome: 'limit', note: 'I cannot find it', user: { email: 'ali@example.com' }, steps: [{ target: 'Deals', text: 'Click Deals.', outcome: 'done' }] }

  it('is off without a webhook or send', async () => {
    const s = createKlavozServer({ providers: { mock: true }, logger: silent })
    expect(((await (await s.fetch(get('/v1/config'))).json()) as ServerConfig).features.handoff).toBeUndefined()
    expect((await s.fetch(post('/v1/handoff', body))).status).toBe(404)
  })

  it('passes the request on to send and the webhook', async () => {
    const sent: unknown[] = []
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'))
    try {
      const s = createKlavozServer({ knowledge, providers: { mock: true }, logger: silent, handoff: { webhook: 'https://hooks.example/x', send: h => { sent.push(h) } } })
      expect(((await (await s.fetch(get('/v1/config'))).json()) as ServerConfig).features.handoff).toBe(true)
      const res = await s.fetch(post('/v1/handoff', body))
      expect(res.status).toBe(200)
      expect(sent[0]).toMatchObject({ goal: 'Export deals', note: 'I cannot find it', outcome: 'limit', user: { email: 'ali@example.com' } })
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://hooks.example/x')
      const posted = JSON.parse(String(init.body))
      expect(posted.app).toBe('Acme CRM')
      expect(posted.text).toContain('Goal: Export deals')
      expect(posted.text).toContain('1. Click Deals. (done)')
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('says so when the webhook fails, and rejects an empty request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 500 }))
    try {
      const s = createKlavozServer({ providers: { mock: true }, logger: silent, handoff: { webhook: 'https://hooks.example/x' } })
      expect((await s.fetch(post('/v1/handoff', body))).status).toBe(502)
      expect((await s.fetch(post('/v1/handoff', { route: '/x' }))).status).toBe(400)
    } finally {
      fetchMock.mockRestore()
    }
  })
})
