import { JsonFile } from './file.js'
import { RateLimiter, RedisRateLimiter } from './limits.js'
import type { LimitOptions, LimitHit } from './limits.js'
import { redisClient } from './redis.js'
import type { RedisCommand } from './redis.js'
import { MemoryReplay, RedisReplay } from './replay-data.js'
import { ReplayStore, maxAgeMs } from './replay.js'
import type { ReplayOptions } from './replay.js'
import { StatsStore } from './stats.js'
import { GoalLog } from './goals.js'

/**
 * Where the server keeps the steps it learned to repeat, its request limits and its stats:
 * - 'memory' (default): in the process. A restart starts afresh.
 * - { file }: also in one JSON file, read at the next start. For one server.
 * - { redis }: in Redis, shared by several servers. An address, or a function that sends a command with your own client.
 */
export type StoreOptions = 'memory' | { file: string } | { redis: string | RedisCommand; prefix?: string }

export interface Store {
  ready: Promise<void>
  limiter: { take(key: string, ip: string | null): LimitHit | null | Promise<LimitHit | null> } | null
  replay: ReplayStore | null
  stats: StatsStore
  /** The questions asked and how their tours ended; null when turned off. */
  goals: GoalLog | null
  /** Runs something that needs the store. Without the store the server goes on, so a failure gives the fallback. */
  attempt<T>(run: () => Promise<T>, fallback: T): Promise<T>
  flush(): Promise<void>
}

/** Part of every key, so that a later version can store something else next to it. */
const FORMAT = '1:'

export function createStore(
  options: StoreOptions | undefined,
  more: { statsFile?: string; limits?: LimitOptions | false; replay?: ReplayOptions | false; goalLog?: boolean },
  warn: (msg: string) => void
): Store {
  const { file: path, redis: target, prefix = 'klavoz:' } = (typeof options === 'object' && options ? options : {}) as { file?: string; redis?: string | RedisCommand; prefix?: string }
  if (options !== undefined && options !== 'memory' && !!path === !!target) throw new Error("Klavoz: store must be 'memory', { file } or { redis }.")

  let warnedAt = -Infinity
  const failed = (e: unknown) => {
    if (Date.now() - warnedAt < 60_000) return
    warnedAt = Date.now()
    warn(`Klavoz: Redis does not answer (${e instanceof Error ? e.message : String(e)}). Tours go on with the model, and limits count in this process.`)
  }
  const replayOptions = more.replay === false ? null : more.replay ?? {}
  const replay = (data: MemoryReplay | RedisReplay) => replayOptions && new ReplayStore(replayOptions, Date.now, data)
  const statsFile = more.statsFile && more.statsFile !== path ? new JsonFile(more.statsFile, warn) : undefined

  if (target) {
    const redis = typeof target === 'string' ? redisClient(target) : target
    const keys = prefix + FORMAT
    const stats = new StatsStore(statsFile ? { file: statsFile } : { redis, prefix: keys, warn: failed })
    const goals = more.goalLog === false ? null : new GoalLog(statsFile ? { file: statsFile } : { redis, prefix: keys, warn: failed })
    return {
      goals,
      ready: Promise.all([statsFile?.ready, redis(['PING']).catch(failed)]).then(() => undefined),
      limiter: more.limits === false ? null : new RedisRateLimiter(more.limits, redis, keys, failed),
      replay: replay(new RedisReplay(redis, keys, maxAgeMs(replayOptions ?? {}))),
      stats,
      attempt: async (run, fallback) => {
        try { return await run() } catch (e) {
          failed(e)
          return fallback
        }
      },
      flush: () => stats.flush()
    }
  }

  const file = path ? new JsonFile(path, warn) : undefined
  const stats = new StatsStore({ file: statsFile ?? file })
  const goals = more.goalLog === false ? null : new GoalLog({ file: statsFile ?? file })
  const limiter = more.limits === false ? null : new RateLimiter(more.limits)
  if (limiter && file) limiter.keepIn(file)
  const memory = replay(new MemoryReplay(file))
  return {
    ready: Promise.all([file?.ready, statsFile?.ready]).then(() => undefined),
    limiter,
    replay: memory,
    goals,
    stats,
    attempt: run => run(),
    flush: async () => {
      await stats.flush()
      await file?.flush()
    }
  }
}
