import type { TourStats } from '@klavoz/protocol'
import type { JsonFile } from './file.js'
import { hash } from './hash.js'
import type { RedisCommand } from './redis.js'

export type Mode = 'tagged' | 'untagged'
export const MODES: Mode[] = ['tagged', 'untagged']

interface Counters {
  started: number
  finished: number
  goalReached: number
  steps: number
  replayed: number
  invalidTargets: number
  failures: number
  modelMs: number
  screenMs: number
  inputTokens: number
  outputTokens: number
  cost: number
}

const empty = (): Counters => ({
  started: 0, finished: 0, goalReached: 0, steps: 0, replayed: 0, invalidTargets: 0, failures: 0,
  modelMs: 0, screenMs: 0, inputTokens: 0, outputTokens: 0, cost: 0
})
const FIELDS = Object.keys(empty()) as (keyof Counters)[]

type All = Record<Mode, Counters>
const none = (): All => ({ tagged: empty(), untagged: empty() })

/** Adds the numbers in `from` (anything, such as a saved file) to the counters. */
function add(to: All, from: unknown): void {
  for (const mode of MODES) {
    const s = (from as Partial<Record<Mode, Partial<Record<keyof Counters, unknown>>>> | null)?.[mode]
    for (const key of FIELDS) {
      const v = Number(s?.[key] ?? 0)
      if (Number.isFinite(v)) to[mode][key] += v
    }
  }
}

/** Most tour ids remembered as started; older ones are forgotten (a tour that never finishes would leak otherwise). */
const MAX_OPEN_TOURS = 50_000
const OPEN_MS = 86_400_000

// KEYS: the counters of each mode. ARGV: how many fields, then the fields, then what to add per key and field.
const ADD = `
local n = tonumber(ARGV[1])
for k = 1, #KEYS do
  for f = 1, n do
    local v = ARGV[1 + n * k + f]
    if v ~= '0' then redis.call('HINCRBYFLOAT', KEYS[k], ARGV[1 + f], v) end
  end
end`

/** Tour measurements per screen-reading mode: in memory, and in a JSON file or in Redis when there is one. */
export class StatsStore {
  /** With Redis: what is not in there yet. */
  private counters = none()
  /** What Redis had when last asked; it counts for every server. */
  private shared = none()
  private open = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Something is not in Redis yet. */
  private unsent = false
  private sending: Promise<void> = Promise.resolve()

  constructor(private keep: { file?: JsonFile; redis?: RedisCommand; prefix?: string; warn?: (e: unknown) => void } = {}) {
    keep.file?.add('modes', () => this.counters, saved => add(this.counters, saved))
  }

  /** Counts a tour as started the first time its id is seen. */
  async start(tourId: string, mode: Mode): Promise<void> {
    if (!tourId || this.open.has(tourId)) return
    if (this.open.size >= MAX_OPEN_TOURS) this.open.clear()
    this.open.add(tourId)
    if (this.keep.redis) {
      try {
        const first = await this.keep.redis(['SET', `${this.keep.prefix}open:${await hash(tourId)}`, '1', 'PX', String(OPEN_MS), 'NX'])
        if (first === null) return
      } catch (e) { this.keep.warn?.(e) }
    }
    this.counters[mode].started++
    this.changed()
  }

  step(mode: Mode, s: { modelMs: number; screenMs: number; inputTokens: number | null; outputTokens: number | null; cost: number | null; failed: boolean; invented: boolean; replayed?: boolean }): void {
    const c = this.counters[mode]
    c.steps++
    if (s.replayed) c.replayed++
    c.modelMs += s.modelMs
    c.screenMs += Math.min(Math.max(s.screenMs, 0), 60_000)
    c.inputTokens += s.inputTokens ?? 0
    c.outputTokens += s.outputTokens ?? 0
    c.cost += s.cost ?? 0
    if (s.failed) c.failures++
    else if (s.invented) c.invalidTargets++
    this.changed()
  }

  /** A step call that failed before the model answered. */
  failure(mode: Mode): void {
    this.counters[mode].failures++
    this.changed()
  }

  finish(tourId: string, mode: Mode, goalReached: boolean): void {
    const c = this.counters[mode]
    c.finished++
    if (goalReached) c.goalReached++
    this.open.delete(tourId)
    this.changed()
  }

  snapshot(): TourStats[] {
    const all = none()
    add(all, this.shared)
    add(all, this.counters)
    return MODES.map(mode => {
      const c = all[mode]
      return {
        mode,
        started: c.started,
        finished: c.finished,
        goalReached: c.goalReached,
        completionRate: c.started === 0 ? 0 : round(c.goalReached / c.started, 3),
        steps: c.steps,
        replayed: c.replayed,
        invalidTargets: c.invalidTargets,
        failures: c.failures,
        averageModelMs: c.steps === 0 ? 0 : Math.round(c.modelMs / c.steps),
        averageScreenMs: c.steps === 0 ? 0 : round(c.screenMs / c.steps, 1),
        inputTokens: c.inputTokens,
        outputTokens: c.outputTokens,
        cost: round(c.cost, 6)
      }
    })
  }

  /** Reads what the other servers counted (with Redis). */
  async refresh(): Promise<void> {
    const { redis, prefix, warn } = this.keep
    if (!redis) return
    await this.flush()
    await this.next(async () => {
      try {
        const [tagged, untagged] = await Promise.all(MODES.map(async mode => {
          const flat = await redis(['HGETALL', `${prefix}stats:${mode}`]) as string[]
          return Object.fromEntries(flat.flatMap((v, i) => i % 2 ? [[flat[i - 1], v]] : []))
        }))
        this.shared = none()
        add(this.shared, { tagged, untagged })
      } catch (e) { warn?.(e) }
    })
  }

  /** Writes what is only in memory now (when there is a file or Redis, and something changed). */
  async flush(): Promise<void> {
    await this.keep.file?.flush()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.next(() => this.send())
  }

  private next(run: () => Promise<void>): Promise<void> {
    return this.sending = this.sending.then(run)
  }

  private changed(): void {
    this.keep.file?.changed()
    if (!this.keep.redis) return
    this.unsent = true
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.next(() => this.send())
    }, 1000)
    const t = this.timer as { unref?: () => void }
    t.unref?.()
  }

  private async send(): Promise<void> {
    const { redis, prefix, warn } = this.keep
    if (!redis || !this.unsent) return
    this.unsent = false
    const sent = this.counters
    this.counters = none()
    try {
      await redis(['EVAL', ADD, '2', ...MODES.map(m => `${prefix}stats:${m}`), String(FIELDS.length), ...FIELDS,
        ...MODES.flatMap(m => FIELDS.map(f => String(sent[m][f])))])
      add(this.shared, sent)
    } catch (e) {
      // Kept for the next time something changes, or the next flush.
      add(this.counters, sent)
      this.unsent = true
      warn?.(e)
    }
  }
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits
