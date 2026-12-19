import type { TourStats } from '@klavoz/protocol'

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

/** Most tour ids remembered as started; older ones are forgotten (a tour that never finishes would leak otherwise). */
const MAX_OPEN_TOURS = 50_000

/** Tour measurements per screen-reading mode, optionally kept in a JSON file. */
export class StatsStore {
  private counters: Record<Mode, Counters> = { tagged: empty(), untagged: empty() }
  private open = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  readonly ready: Promise<void>

  constructor(private file?: string, private warn: (msg: string) => void = () => undefined) {
    this.ready = file ? this.load(file) : Promise.resolve()
  }

  /** Counts a tour as started the first time its id is seen. */
  start(tourId: string, mode: Mode): void {
    if (!tourId || this.open.has(tourId)) return
    if (this.open.size >= MAX_OPEN_TOURS) this.open.clear()
    this.open.add(tourId)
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
    return MODES.map(mode => {
      const c = this.counters[mode]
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

  /** Writes the file now (when there is one and something changed). */
  async flush(): Promise<void> {
    if (!this.file) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
      this.writing = this.writing.then(() => this.write())
    }
    await this.writing
  }

  private changed(): void {
    if (!this.file || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.writing = this.writing.then(() => this.write())
    }, 1000)
    const t = this.timer as { unref?: () => void }
    t.unref?.()
  }

  private async load(file: string): Promise<void> {
    try {
      const fs = await import('node:fs/promises')
      const text = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => e.code === 'ENOENT' ? null : Promise.reject(e))
      if (text === null) return
      const saved = JSON.parse(text) as { modes?: Partial<Record<Mode, Partial<Counters>>> }
      for (const mode of MODES) {
        const s = saved.modes?.[mode]
        if (!s) continue
        const c = this.counters[mode]
        for (const key of Object.keys(c) as (keyof Counters)[]) {
          const v = s[key]
          if (typeof v === 'number' && Number.isFinite(v)) c[key] += v
        }
      }
    } catch (e) {
      this.warn(`Klavoz: could not read the stats file ${file}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private async write(): Promise<void> {
    if (!this.file) return
    try {
      const fs = await import('node:fs/promises')
      const tmp = `${this.file}.tmp`
      await fs.writeFile(tmp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), modes: this.counters }, null, 2))
      await fs.rename(tmp, this.file)
    } catch (e) {
      this.warn(`Klavoz: could not write the stats file ${this.file}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits
