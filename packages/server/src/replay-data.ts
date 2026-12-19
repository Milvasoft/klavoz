import type { ParsedStep } from '@klavoz/protocol'
import type { JsonFile } from './file.js'
import { hash } from './hash.js'
import type { RedisCommand } from './redis.js'

/** App versions kept side by side: not everyone has the newest one yet (an app store, an open tab). */
const MAX_VERSIONS = 3
const MAX_GOALS = 500
const MAX_SITUATIONS = 60
const MAX_SAME = MAX_GOALS * 4
const MAX_OPEN_TOURS = 5000
const TOUR_MS = 6 * 3_600_000

export interface Wording {
  text: string
  /** Words of the text that came from that user's own screen, question or data. */
  borrowed: string[]
}

export interface Kept {
  /** What it points at and how; two steps with the same id are the same step. */
  id: string
  role: string
  /** The target's data-tour, else its label without its state; null for the closing step. */
  name: string | null
  tagged: boolean
  mark: string
  waitFor: ParsedStep['waitFor']
  done: boolean
  /** The same step as written for different users; each is shown to those who have its borrowed words. */
  wordings: Wording[]
  /** Fingerprint of everything on the screen; the closing step needs the same screen again. */
  screen: string
  tours: number
  shown: number
  failed: number
  at: number
}

export interface Taken {
  text: string
  situation: string
  route: string
  step: Kept | null
  /** The id of the kept step that was shown, when it was one. */
  replayed: string | null
  failed: boolean
  done: boolean
}

export interface OpenTour {
  version: string
  goal: string
  /** Its beginning was not seen (a restart in between), so whose words are whose is not known: nothing is learned from it. */
  partial: boolean
  words: string[]
  taken: Record<number, Taken>
}

/** Where the replay keeps what it learned, and the tours that are going on. */
export interface ReplayData {
  tour(id: string): Promise<OpenTour | null>
  saveTour(id: string, tour: OpenTour): Promise<void>
  dropTour(id: string): Promise<void>
  /** The version is in use: the ones that are not are dropped first. */
  touch(version: string): Promise<void>
  /** The known question that this one is another wording of. */
  sameAs(version: string, goal: string): Promise<string | null>
  setSame(version: string, goal: string, known: string): Promise<void>
  /** Known questions, the newest last. */
  goals(version: string): Promise<string[]>
  kept(version: string, goal: string, situation: string): Promise<Kept[]>
  /** Changes the steps of one situation. `change` may run again when another server changed them meanwhile. */
  update(version: string, goal: string, situation: string, change: (list: Kept[]) => Kept[]): Promise<void>
}

interface Version {
  goals: Map<string, Map<string, Kept[]>>
  /** Another wording of a known question. */
  same: Map<string, string>
}

type SavedVersion = { name: string; goals: Array<[string, Array<[string, Kept[]]>]>; same: Array<[string, string]> }

/** In this process; with a file, what was learned is also there. Tours that are going on are never written to it. */
export class MemoryReplay implements ReplayData {
  private versions = new Map<string, Version>()
  private tours = new Map<string, OpenTour>()

  constructor(private file?: JsonFile) {
    file?.add('replay', () => [...this.versions].map(([name, v]): SavedVersion => ({
      name, goals: [...v.goals].map(([goal, situations]) => [goal, [...situations]]), same: [...v.same]
    })), saved => {
      this.versions = new Map((saved as SavedVersion[]).map(v => [v.name, {
        goals: new Map(v.goals.map(([goal, situations]) => [goal, new Map(situations)])), same: new Map(v.same)
      }]))
    })
  }

  async tour(id: string) { return this.tours.get(id) ?? null }
  async saveTour(id: string, tour: OpenTour) { put(this.tours, id, tour, MAX_OPEN_TOURS) }
  async dropTour(id: string) { this.tours.delete(id) }

  async touch(version: string) {
    const v = this.versions.get(version)
    if (v) put(this.versions, version, v, MAX_VERSIONS)
  }

  async sameAs(version: string, goal: string) { return this.versions.get(version)?.same.get(goal) ?? null }

  async setSame(version: string, goal: string, known: string) {
    const v = this.versions.get(version)
    if (!v) return
    put(v.same, goal, known, MAX_SAME)
    this.file?.changed()
  }

  async goals(version: string) { return [...this.versions.get(version)?.goals.keys() ?? []] }
  async kept(version: string, goal: string, situation: string) { return this.versions.get(version)?.goals.get(goal)?.get(situation) ?? [] }

  async update(version: string, goal: string, situation: string, change: (list: Kept[]) => Kept[]) {
    const v: Version = this.versions.get(version) ?? { goals: new Map(), same: new Map() }
    const situations = v.goals.get(goal) ?? new Map<string, Kept[]>()
    const before = situations.get(situation)
    const list = change(before ?? [])
    if (!list.length && !before) return
    if (list.length) put(situations, situation, list, MAX_SITUATIONS)
    else situations.delete(situation)
    if (situations.size) put(v.goals, goal, situations, MAX_GOALS)
    else v.goals.delete(goal)
    put(this.versions, version, v, MAX_VERSIONS)
    this.file?.changed()
  }
}

/** Sets an entry as the newest one and drops the oldest past the limit. */
function put<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) map.delete(map.keys().next().value!)
}

// KEYS: the question's steps, the questions of the version, the versions.
// ARGV: situation, the value as read, the new one, most situations, ms to keep, now, question, version.
// Each value starts with the time it was written, so the oldest one can go. Answers [written, questions, versions].
const SWAP = `
if (redis.call('HGET', KEYS[1], ARGV[1]) or '') ~= ARGV[2] then return {0, 0, 0} end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
if redis.call('HLEN', KEYS[1]) > tonumber(ARGV[4]) then
  local all, oldest, field = redis.call('HGETALL', KEYS[1]), nil, nil
  for i = 1, #all, 2 do
    local at = tonumber(string.match(all[i + 1], '^%d+')) or 0
    if all[i] ~= ARGV[1] and (not oldest or at < oldest) then oldest, field = at, all[i] end
  end
  redis.call('HDEL', KEYS[1], field)
end
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('ZADD', KEYS[2], ARGV[6], ARGV[7]) else redis.call('ZREM', KEYS[2], ARGV[7]) end
redis.call('ZADD', KEYS[3], ARGV[6], ARGV[8])
for i = 1, 3 do redis.call('PEXPIRE', KEYS[i], ARGV[5]) end
return {1, redis.call('ZCARD', KEYS[2]), redis.call('ZCARD', KEYS[3])}`

const TRIM = `
local over = redis.call('ZCARD', KEYS[1]) - tonumber(ARGV[1])
if over > 0 then return redis.call('ZPOPMIN', KEYS[1], over) end
return {}`

const SAME = `
if redis.call('EXISTS', KEYS[2]) == 0 then return 0 end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then redis.call('DEL', KEYS[1]) end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return redis.call('PEXPIRE', KEYS[1], ARGV[4])`

/** In Redis, shared by every server with the same prefix. */
export class RedisReplay implements ReplayData {
  private keepMs: string

  constructor(private redis: RedisCommand, private prefix: string, keepMs: number, private now: () => number = Date.now) {
    this.keepMs = String(Math.round(Math.min(Math.max(keepMs, 1000), 3650 * 86_400_000)))
  }

  async tour(id: string) {
    const saved = await this.redis(['GET', await this.key('tour', id)])
    return saved ? JSON.parse(saved as string) as OpenTour : null
  }

  async saveTour(id: string, tour: OpenTour) {
    await this.redis(['SET', await this.key('tour', id), JSON.stringify(tour), 'PX', String(TOUR_MS)])
  }

  async dropTour(id: string) { await this.redis(['DEL', await this.key('tour', id)]) }
  async touch(version: string) { await this.redis(['ZADD', `${this.prefix}versions`, 'XX', String(this.now()), version]) }
  async sameAs(version: string, goal: string) { return await this.redis(['HGET', await this.key('same', version), goal]) as string | null }

  async setSame(version: string, goal: string, known: string) {
    await this.redis(['EVAL', SAME, '2', await this.key('same', version), await this.key('goals', version), goal, known, String(MAX_SAME), this.keepMs])
  }

  async goals(version: string) { return await this.redis(['ZRANGE', await this.key('goals', version), '0', '-1']) as string[] }

  async kept(version: string, goal: string, situation: string) {
    return listOf(await this.redis(['HGET', await this.key('steps', version, goal), situation]) as string | null)
  }

  async update(version: string, goal: string, situation: string, change: (list: Kept[]) => Kept[]) {
    const steps = await this.key('steps', version, goal)
    const goals = await this.key('goals', version)
    const versions = `${this.prefix}versions`
    // Another server may change the same steps in between: then again, with what it wrote.
    for (let i = 0; i < 10; i++) {
      const before = await this.redis(['HGET', steps, situation]) as string | null
      const list = change(listOf(before))
      if (!list.length && !before) return
      const after = list.length ? `${this.now()}|${JSON.stringify(list)}` : ''
      const [written, questions, kept] = await this.redis(['EVAL', SWAP, '3', steps, goals, versions,
        situation, before ?? '', after, String(MAX_SITUATIONS), this.keepMs, String(this.now()), goal, version]) as number[]
      if (!written) continue
      if (questions > MAX_GOALS) {
        const old = await this.trim(goals, MAX_GOALS)
        if (old.length) await this.redis(['DEL', ...await Promise.all(old.map(g => this.key('steps', version, g)))])
      }
      if (kept > MAX_VERSIONS) for (const v of await this.trim(versions, MAX_VERSIONS)) await this.drop(v)
      return
    }
  }

  private async drop(version: string) {
    const steps = await Promise.all((await this.goals(version)).map(g => this.key('steps', version, g)))
    await this.redis(['DEL', await this.key('goals', version), await this.key('same', version), ...steps])
  }

  private async trim(key: string, max: number): Promise<string[]> {
    const popped = await this.redis(['EVAL', TRIM, '1', key, String(max)]) as string[]
    return popped.filter((_, i) => i % 2 === 0)
  }

  private async key(kind: string, ...names: string[]) { return `${this.prefix}${kind}:${await hash(JSON.stringify(names))}` }
}

const listOf = (value: string | null) => value ? JSON.parse(value.slice(value.indexOf('|') + 1)) as Kept[] : []
