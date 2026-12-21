import { describe, expect, it } from 'vitest'
import { checkMap, createKlavozServer } from '../src/index.js'
import type { UsageEvent } from '../src/index.js'
import { post, readEvents, silent, tourRequest } from './helpers.js'

describe('onUsage', () => {
  it('reports each tour step and chat answer', async () => {
    const seen: UsageEvent[] = []
    const s = createKlavozServer({
      providers: { mock: true }, logger: silent, replay: false,
      models: [{ id: 'mock/mock', label: 'Mock', provider: 'mock', price: { input: 1, output: 2 } }],
      onUsage: u => { seen.push(u) }
    })
    expect((await s.fetch(post('/v1/tour/next', tourRequest()))).status).toBe(200)
    await readEvents(await s.fetch(post('/v1/chat', { messages: [{ role: 'user', content: 'hi' }] })))
    expect(seen.map(u => u.kind)).toEqual(['tour-step', 'chat'])
    expect(seen[0]).toMatchObject({ model: 'mock/mock', replayed: false, failed: false })
    expect(typeof seen[0].cost).toBe('number')
  })

  it('goes on when the callback throws', async () => {
    const s = createKlavozServer({ providers: { mock: true }, logger: silent, onUsage: () => { throw new Error('x') } })
    expect((await s.fetch(post('/v1/tour/next', tourRequest()))).status).toBe(200)
  })
})

describe('checkMap', () => {
  it('checks a map without the code', () => {
    const r = checkMap([
      { tour: 'a', label: 'A', does: 'x' },
      { tour: 'b', label: 'B', open: ['a', 'zzz'] },
      { tour: 'c', label: 'C', open: ['c'], does: 'y' }
    ])
    expect(r.errors).toEqual(['b: opens through "zzz", which is not in the map', 'c: opens through itself'])
    expect(r.warnings).toEqual(['b: say what it does ("does"); that is how a question finds it'])
  })
})
