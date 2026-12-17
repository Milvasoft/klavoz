import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, describe, expect, it } from 'vitest'
import { createKlavozServer } from '../src/index.js'
import { serve } from '../src/node.js'
import { knowledge, readEvents, silent, tourRequest } from './helpers.js'

describe('node adapter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'klavoz-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('serves JSON and streams the chat over node:http', async () => {
    const server = createKlavozServer({ knowledge, providers: { mock: true }, logger: silent, basePath: '/klavoz' })
    const http = await serve(server, { port: 0, host: '127.0.0.1' })
    try {
      const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/klavoz`
      const config = await fetch(`${base}/v1/config`)
      expect(config.status).toBe(200)
      expect((await config.json()).defaultModel).toBe('mock/mock')

      const step = await fetch(`${base}/v1/tour/next`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(tourRequest()) })
      expect(await step.json()).toMatchObject({ target: 'e2' })

      const chat = await fetch(`${base}/v1/chat`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'How do I add a contact?' }] }) })
      expect(chat.headers.get('content-type')).toMatch(/event-stream/)
      const events = await readEvents(chat)
      expect(events.map(e => e.type)).toContain('tool')
      expect(events[events.length - 1].type).toBe('done')
    } finally {
      await new Promise(r => http.close(r))
    }
  })

  it('keeps stats in a file', async () => {
    const file = join(dir, 'stats.json')
    const a = createKlavozServer({ providers: { mock: true }, logger: silent, statsFile: file })
    await a.fetch(new Request('http://t/v1/tour/next', { method: 'POST', body: JSON.stringify({ ...tourRequest(), mode: 'untagged' }) }))
    await a.flush()
    expect(JSON.parse(readFileSync(file, 'utf8')).modes.untagged.steps).toBe(1)

    const b = createKlavozServer({ providers: { mock: true }, logger: silent, statsFile: file })
    const stats = await (await b.fetch(new Request('http://t/v1/tour/stats'))).json()
    expect(stats.find((s: { mode: string }) => s.mode === 'untagged')).toMatchObject({ started: 1, steps: 1 })
  })
})
