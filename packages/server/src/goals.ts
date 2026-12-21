import { cut, maskPersonal } from '@klavoz/protocol'
import type { GoalReport, TourFinishRequest } from '@klavoz/protocol'
import type { JsonFile } from './file.js'
import { hash } from './hash.js'
import type { RedisCommand } from './redis.js'

/** How many questions are kept; the ones asked longest ago go first. */
export const MAX_GOALS = 2000
const MAX_ROUTES = 10

interface Entry {
  goal: string
  asked: number
  reached: number
  endings: Record<string, number>
  routes: Record<string, number>
  lastStep?: string
  last: number
}

/** The question as it is counted: masked, short, one spacing, lower case. Other words are other questions. */
export function goalKey(goal: string): string {
  return maskPersonal(cut(goal, 200)).toLowerCase()
}

/**
 * The questions users asked and how their tours ended: the report of what users look for and do not find. Only the
 * goal (masked), the page and the last step text are kept, never the screen.
 */
export class GoalLog {
  private entries = new Map<string, Entry>()

  constructor(private keep: { file?: JsonFile; redis?: RedisCommand; prefix?: string; warn?: (e: unknown) => void; now?: () => number } = {}) {
    keep.file?.add('goals', () => [...this.entries.values()], saved => {
      if (!Array.isArray(saved)) return
      for (const e of saved as Entry[]) if (e && typeof e.goal === 'string') this.entries.set(goalKey(e.goal), { ...e, endings: { ...e.endings }, routes: { ...e.routes } })
    })
  }

  private now() { return this.keep.now?.() ?? Date.now() }

  async finish(r: TourFinishRequest): Promise<void> {
    if (!r.goal?.trim() || r.outcome === 'restarted') return
    const goal = maskPersonal(cut(r.goal, 200))
    const key = goalKey(goal)
    const route = r.goalReached ? '' : maskPersonal(cut(r.route, 200))
    const lastStep = r.goalReached ? undefined : maskPersonal(cut(r.lastStep, 300)) || undefined
    const { redis, prefix = '', warn } = this.keep
    if (redis) {
      try {
        const id = await hash(key)
        const k = `${prefix}goal:${id}`
        await redis(['HINCRBY', k, 'asked', '1'])
        if (r.goalReached) await redis(['HINCRBY', k, 'reached', '1'])
        await redis(['HINCRBY', k, `end:${r.outcome}`, '1'])
        if (route) await redis(['HINCRBY', k, `route:${route}`, '1'])
        await redis(['HSET', k, 'goal', goal, ...(lastStep ? ['lastStep', lastStep] : [])])
        await redis(['ZADD', `${prefix}goals`, String(this.now()), id])
        // The oldest beyond the cap are dropped with their counts.
        const old = await redis(['ZRANGE', `${prefix}goals`, '0', String(-MAX_GOALS - 1)]) as string[]
        if (old?.length) {
          await redis(['ZREM', `${prefix}goals`, ...old])
          await redis(['DEL', ...old.map(o => `${prefix}goal:${o}`)])
        }
        return
      } catch (e) { warn?.(e) }
    }
    const e = this.entries.get(key) ?? { goal, asked: 0, reached: 0, endings: {}, routes: {}, last: 0 }
    e.asked++
    if (r.goalReached) e.reached++
    e.endings[r.outcome] = (e.endings[r.outcome] ?? 0) + 1
    if (route) e.routes[route] = (e.routes[route] ?? 0) + 1
    if (lastStep) e.lastStep = lastStep
    e.last = this.now()
    this.entries.delete(key)
    this.entries.set(key, e)
    if (this.entries.size > MAX_GOALS) this.entries.delete(this.entries.keys().next().value!)
    this.keep.file?.changed()
  }

  /** The questions, those that most often did not get there first. */
  async report(options: { limit?: number; missedOnly?: boolean } = {}): Promise<GoalReport[]> {
    let list = [...this.entries.values()]
    const { redis, prefix = '', warn } = this.keep
    if (redis) {
      try {
        const ids = await redis(['ZREVRANGE', `${prefix}goals`, '0', String(MAX_GOALS - 1), 'WITHSCORES']) as string[]
        list = []
        for (let i = 0; i < ids.length; i += 2) {
          const flat = await redis(['HGETALL', `${prefix}goal:${ids[i]}`]) as string[]
          const h: Record<string, string> = {}
          for (let j = 0; j < flat.length; j += 2) h[flat[j]] = flat[j + 1]
          if (!h.goal) continue
          const pick = (p: string) => Object.fromEntries(Object.entries(h).filter(([k]) => k.startsWith(p)).map(([k, v]) => [k.slice(p.length), Number(v)]))
          list.push({ goal: h.goal, asked: Number(h.asked ?? 0), reached: Number(h.reached ?? 0), endings: pick('end:'), routes: pick('route:'), lastStep: h.lastStep, last: Number(ids[i + 1]) })
        }
      } catch (e) { warn?.(e) }
    }
    const reports = list.map((e): GoalReport => ({
      goal: e.goal,
      asked: e.asked,
      reached: e.reached,
      missRate: e.asked ? Math.round(((e.asked - e.reached) / e.asked) * 1000) / 1000 : 0,
      endings: e.endings,
      stoppedOn: Object.entries(e.routes).sort((a, b) => b[1] - a[1]).slice(0, MAX_ROUTES).map(([route, times]) => ({ route, times })),
      ...(e.lastStep ? { lastStep: e.lastStep } : {}),
      lastAsked: new Date(e.last).toISOString()
    }))
      .filter(r => !options.missedOnly || r.reached < r.asked)
      .sort((a, b) => (b.asked - b.reached) - (a.asked - a.reached) || b.asked - a.asked)
    return reports.slice(0, Math.max(1, Math.min(options.limit ?? 200, MAX_GOALS)))
  }
}
