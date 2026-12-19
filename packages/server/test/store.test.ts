import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createKlavozServer } from '../src/index.js'
import type { KlavozProvider, KlavozServer, KlavozServerOptions, StoreOptions } from '../src/index.js'
import { redisClient } from '../src/redis.js'
import { RedisReplay } from '../src/replay-data.js'
import type { Kept } from '../src/replay-data.js'
import { get, post, silent, tourRequest } from './helpers.js'

/** The tests with a real Redis run when this names one: KLAVOZ_TEST_REDIS=redis://localhost:6379 */
const REDIS = process.env.KLAVOZ_TEST_REDIS

let dir: string
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'klavoz-store-')) })
afterAll(() => rm(dir, { recursive: true, force: true }))

/** Always the same step. */
const model: KlavozProvider = {
  name: 'fake',
  complete: async () => ({ text: '{"target":"e2","text":"Open it.","waitFor":"click","done":false}', inputTokens: 1, outputTokens: 1, model: 'f' }),
  async *stream() { /* unused */ }
}

const server = (store: StoreOptions | undefined, o: KlavozServerOptions = {}) =>
  createKlavozServer({ providers: { custom: { fake: model } }, models: [{ id: 'fake/f', label: 'F', provider: 'fake' }], logger: silent, store, replay: { minTours: 1 }, ...o })

const screens = [{ route: '/a' }, { route: '/b' }]
/** A tour of two steps; each request goes to the next of the servers. Returns which steps came without the model. */
async function tour(tourId: string, ...servers: KlavozServer[]): Promise<boolean[]> {
  let n = 0
  const next = () => servers[n++ % servers.length]
  const steps: Array<{ target: string | null; text: string; outcome: 'done' }> = []
  const replayed: boolean[] = []
  for (const screen of screens) {
    const step = await (await next().fetch(post('/v1/tour/next', tourRequest({ tourId, version: '1', steps, screen })))).json()
    replayed.push(!!step.metrics.replayed)
    steps.push({ target: null, text: step.text, outcome: 'done' })
  }
  await next().fetch(post('/v1/tour/finish', { tourId, mode: 'tagged', outcome: 'goal', goalReached: true, steps: 2 }))
  return replayed
}
const stats = async (s: KlavozServer) => (await (await s.fetch(get('/v1/tour/stats'))).json())[0]
const status = async (s: KlavozServer) => (await s.fetch(post('/v1/tour/next', tourRequest()))).status

describe('store in a file', () => {
  it('keeps learned steps, stats and the total of a key across restarts', async () => {
    const store = { file: join(dir, 'new-folder', 'data.json') }
    const a = server(store, { limits: { perKeyPerDay: 5 } })
    expect(await tour('t1', a)).toEqual([false, false])
    await a.flush()
    const b = server(store, { limits: { perKeyPerDay: 5 } })
    expect(await tour('t2', b)).toEqual([true, true])
    expect(await stats(b)).toMatchObject({ started: 2, finished: 2, steps: 4, replayed: 2 })
    expect([await status(b), await status(b)]).toEqual([200, 429])
  })

  it('writes no address and no screen of a tour that is going on', async () => {
    const file = join(dir, 'private.json')
    const s = server({ file })
    await s.fetch(post('/v1/tour/next', tourRequest({ tourId: 'x', version: '1', screen: { title: 'Globex Ltd' } })), { ip: '203.0.113.9' })
    await s.flush()
    const text = await readFile(file, 'utf8')
    expect(text).toContain('"replay"')
    expect(text).not.toMatch(/203\.0\.113\.9|globex/i)
  })

  it('reads an old stats file, and starts without a part it cannot read', async () => {
    const file = join(dir, 'old.json')
    await writeFile(file, JSON.stringify({ version: 1, modes: { tagged: { started: 7 } }, replay: 5 }))
    const warnings: string[] = []
    const s = server({ file }, { logger: { info() {}, warn: m => warnings.push(m) } })
    expect((await stats(s)).started).toBe(7)
    expect(warnings.join()).toContain('"replay"')
  })

  it('refuses a store it does not know', () => {
    for (const store of ['redis', {}, { file: 'a', redis: 'redis://b' }]) expect(() => server(store as StoreOptions)).toThrow(/store must be/)
    expect(() => server({ redis: 'http://user:secret@host' })).toThrow(/redis:\/\//)
    expect(() => server({ redis: 'redis://user:secret@host/app' })).toThrow(/database number/)
  })
})

describe('the Redis client', () => {
  const listen = async (onData: (socket: Socket, text: string) => void) => {
    const s = createServer(socket => { socket.on('error', () => undefined); socket.on('data', d => onData(socket, String(d))) })
    await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
    return { port: (s.address() as AddressInfo).port, close: () => s.close() }
  }

  it('logs in, picks the database, and reads answers that arrive in pieces', async () => {
    const seen: string[] = []
    const fake = await listen(async (socket, text) => {
      for (const name of ['AUTH', 'SELECT', 'PING']) if (text.includes(name)) { seen.push(text); socket.write('+OK\r\n'); return }
      for (const c of Buffer.from('*4\r\n$6\r\nİş\r\n\r\n$-1\r\n:42\r\n*0\r\n')) { socket.write(Buffer.from([c])); await new Promise(r => setImmediate(r)) }
    })
    const redis = redisClient(`redis://me:p%40ss@127.0.0.1:${fake.port}/3`)
    expect(await redis(['ANY'])).toEqual(['İş\r\n', null, 42, []])
    expect(seen[0]).toContain('$2\r\nme\r\n$4\r\np@ss')
    expect(seen[1]).toContain('$1\r\n3')
    fake.close()
  })

  it('gives an error answer to its own command only, and connects again after the connection broke', async () => {
    let connections = 0
    const fake = await listen((socket, text) => {
      if (text.includes('PING')) { connections++; socket.write('+PONG\r\n') }
      else if (text.includes('BAD')) socket.write('-ERR no\r\n')
      else if (text.includes('CUT')) socket.destroy()
      else socket.write(':1\r\n')
    })
    const redis = redisClient(`redis://127.0.0.1:${fake.port}`)
    await expect(redis(['BAD'])).rejects.toThrow('ERR no')
    expect(await redis(['X'])).toBe(1)
    await expect(redis(['CUT'])).rejects.toThrow()
    await expect(redis(['X'])).rejects.toThrow()
    await new Promise(r => setTimeout(r, 2100))
    expect(await redis(['X'])).toBe(1)
    expect(connections).toBe(2)
    fake.close()
  })

  it('does not stop tours when Redis does not answer', async () => {
    const fake = await listen(() => undefined)
    const warnings: string[] = []
    const s = server({ redis: `redis://:secret@127.0.0.1:${fake.port}` }, { limits: { perKeyPerDay: 2 }, logger: { info() {}, warn: m => warnings.push(m) } })
    expect([await status(s), await status(s), await status(s)]).toEqual([200, 200, 429])
    expect((await stats(s)).steps).toBe(2)
    expect(warnings.filter(w => w.includes('Redis'))).toHaveLength(1)
    expect(warnings.join()).not.toContain('secret')
    fake.close()
  })
})

describe.skipIf(!REDIS)('store in Redis', () => {
  const redis = redisClient(REDIS ?? 'redis://localhost')
  let n = 0
  const fresh = () => `klavoz-test:${Date.now()}-${++n}:`
  const keys = async (prefix: string) => await redis(['KEYS', `${prefix}*`]) as string[]
  afterAll(async () => { for (const k of await keys('klavoz-test:')) await redis(['DEL', k]) })

  it('lets servers share a tour, what they learned, and the stats', async () => {
    const store = { redis: REDIS!, prefix: fresh() }
    const [a, b, c] = [server(store), server(store), server(store)]
    expect(await tour('t1', a, b)).toEqual([false, false])
    expect(await tour('t2', b, a)).toEqual([true, true])
    await Promise.all([a.flush(), b.flush()])
    expect(await stats(c)).toMatchObject({ started: 2, finished: 2, goalReached: 2, steps: 4, replayed: 2 })
    for (const k of await keys(store.prefix)) if (!k.includes('stats:')) expect(Number(await redis(['PTTL', k]))).toBeGreaterThan(0)
  })

  it('keeps the stats of an outage and sends them afterwards', async () => {
    let down = false
    const store = { redis: async (c: string[]) => { if (down) throw new Error('down'); return redis(c) }, prefix: fresh() }
    const [a, b] = [server(store), server(store)]
    await tour('t1', a)
    await a.flush()
    down = true
    await tour('t2', a)
    await a.flush()
    down = false
    expect((await stats(b)).steps).toBe(2)
    await a.flush()
    expect(await stats(b)).toMatchObject({ started: 2, finished: 2, steps: 4 })
  })

  it('works through a function of another client', async () => {
    const s = server({ redis: c => redis(c), prefix: fresh() })
    await tour('t1', s)
    expect(await tour('t2', s)).toEqual([true, true])
  })

  it('counts the limits of several servers together', async () => {
    const store = { redis: REDIS!, prefix: fresh() }
    const servers = [1, 2, 3].map(() => server(store, { limits: { perKeyPerDay: 10 } }))
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => status(servers[i % 3])))
    expect(answers.filter(x => x === 200)).toHaveLength(10)
    const stopped = await servers[0].fetch(post('/v1/tour/next', tourRequest()))
    expect(Number(stopped.headers.get('retry-after'))).toBeGreaterThan(86_000)
  })

  const step = (id: string, tours = 1): Kept => ({ id, role: 'button', name: id, tagged: true, mark: '', waitFor: 'click', done: false, wordings: [], screen: '', tours, shown: 0, failed: 0, at: 0 })

  it('loses no change when servers write the same step at once', async () => {
    const prefix = fresh()
    const data = [1, 2, 3, 4].map(() => new RedisReplay(redisClient(REDIS!), prefix, 60_000))
    await data[0].update('1', 'g', 's', () => [step('x', 0)])
    await Promise.all(data.map(d => d.update('1', 'g', 's', list => list.map(k => ({ ...k, tours: k.tours + 1 })))))
    expect((await data[0].kept('1', 'g', 's'))[0].tours).toBe(4)
  })

  it('stays within its bounds and drops the oldest', async () => {
    const prefix = fresh()
    let now = 1000
    const data = new RedisReplay(redis, prefix, 60_000, () => ++now)
    for (let i = 0; i < 503; i++) await data.update('1', `g${i}`, 's', () => [step('x')])
    const goals = await data.goals('1')
    expect([goals.length, goals[0], goals.at(-1)]).toEqual([500, 'g3', 'g502'])
    expect(await data.kept('1', 'g0', 's')).toEqual([])
    for (let i = 0; i < 62; i++) await data.update('1', 'g502', `s${i}`, () => [step('x')])
    expect(await data.kept('1', 'g502', 's0')).toEqual([])
    expect(await data.kept('1', 'g502', 's61')).toHaveLength(1)
    await data.setSame('1', 'other', 'g502')
    expect(await data.sameAs('1', 'other')).toBe('g502')
    // Version 1 is used again, so 2 is the one to go, with all it has.
    await data.update('2', 'g', 's', () => [step('x')])
    await data.update('3', 'g', 's', () => [step('x')])
    await data.touch('1')
    await data.update('4', 'g', 's', () => [step('x')])
    expect([await data.goals('1'), await data.goals('2'), await data.goals('3')].map(g => g.length)).toEqual([500, 0, 1])
    await data.update('3', 'g', 's', () => [])
    expect(await data.goals('3')).toEqual([])
  })
})
