import type { JsonFile } from './file.js'
import { hash } from './hash.js'
import type { RedisCommand } from './redis.js'

/**
 * Request limits. A public key is visible in the browser, so anyone can copy it: these limits bound what a copied key
 * can spend. They count the requests that call a model (tour steps and chat messages). Counters live in memory, per
 * process: several instances each keep their own, unless they share a Redis.
 */
export interface LimitOptions {
  /** Model requests a minute from one client (IP address). Default 300, so an office behind one address fits; 0 turns it off. */
  perMinute?: number
  /** Model requests a day from one client. Default 5000; 0 turns it off. */
  perDay?: number
  /** Model requests a day with one public key (or all of them, without keys), whoever sends them. Default 10000; 0 turns it off. */
  perKeyPerDay?: number
}

export interface LimitHit {
  /** Seconds until the window starts again. */
  retryAfter: number
  scope: 'minute' | 'day' | 'key'
}

const MINUTE = 60_000
const DAY = 86_400_000
/** Most counters kept; past it the expired ones go first, then the oldest. */
const MAX_COUNTERS = 100_000

interface Counter { count: number; resetAt: number }

interface Check { id: string; limit: number; window: number; scope: LimitHit['scope'] }

/** What to count for a request. */
function checksFor(limits: Required<LimitOptions>, key: string, ip: string | null): Check[] {
  // This machine itself is a developer or a proxy in front, never one client.
  const client = ip && !isLoopback(ip) ? clientOf(ip) : null
  const checks: Check[] = [{ id: `k|${key}`, limit: limits.perKeyPerDay, window: DAY, scope: 'key' }]
  // Without an address every user would share one counter, so only the key's total applies.
  if (client) {
    checks.unshift(
      { id: `m|${client}`, limit: limits.perMinute, window: MINUTE, scope: 'minute' },
      { id: `d|${client}`, limit: limits.perDay, window: DAY, scope: 'day' }
    )
  }
  return checks.filter(c => c.limit > 0)
}

const retryAfter = (ms: number) => Math.max(1, Math.ceil(ms / 1000))

const limitsOf = (options: LimitOptions): Required<LimitOptions> => ({
  perMinute: limit(options.perMinute, 300, 'perMinute'),
  perDay: limit(options.perDay, 5000, 'perDay'),
  perKeyPerDay: limit(options.perKeyPerDay, 10_000, 'perKeyPerDay')
})

export class RateLimiter {
  private readonly counters = new Map<string, Counter>()
  private readonly limits: Required<LimitOptions>
  private file: JsonFile | null = null

  constructor(options: LimitOptions = {}, private readonly now: () => number = Date.now, private readonly max = MAX_COUNTERS) {
    this.limits = limitsOf(options)
  }

  /** The totals of the keys outlive a restart. Those of clients do not: their addresses are not written anywhere. */
  keepIn(file: JsonFile): void {
    this.file = file
    file.add('limits', () => [...this.counters].filter(([id, c]) => id.startsWith('k|') && c.resetAt > this.now()), saved => {
      for (const [id, c] of saved as Array<[string, Counter]>) this.counters.set(id, { count: c.count, resetAt: c.resetAt })
    })
  }

  /** Counts a request, or says which limit stops it. A stopped request uses up none of the limits. */
  take(key: string, ip: string | null): LimitHit | null {
    const now = this.now()
    const active = checksFor(this.limits, key, ip)
    for (const c of active) {
      const counter = this.counters.get(c.id)
      if (counter && counter.resetAt > now && counter.count >= c.limit) {
        return { retryAfter: retryAfter(counter.resetAt - now), scope: c.scope }
      }
    }
    for (const c of active) {
      const counter = this.counters.get(c.id)
      if (counter && counter.resetAt > now) counter.count++
      else {
        this.counters.delete(c.id)
        this.makeRoom(now)
        this.counters.set(c.id, { count: 1, resetAt: now + c.window })
      }
    }
    this.file?.changed()
    return null
  }

  private makeRoom(now: number): void {
    if (this.counters.size < this.max) return
    for (const [id, c] of this.counters) if (c.resetAt <= now) this.counters.delete(id)
    // A key's total is never dropped: losing it would lift the limit that matters most.
    for (const id of this.counters.keys()) {
      if (this.counters.size < this.max) break
      if (!id.startsWith('k|')) this.counters.delete(id)
    }
  }
}

// ARGV: the limit and the window of each key. Answers which key is used up and for how long, or {0, 0}.
const TAKE = `
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i * 2 - 1]) then return {i, redis.call('PTTL', key)} end
end
for i, key in ipairs(KEYS) do
  if redis.call('INCR', key) == 1 then redis.call('PEXPIRE', key, ARGV[i * 2]) end
end
return {0, 0}`

/** The same limits for several servers together. While Redis does not answer, each counts for itself. */
export class RedisRateLimiter {
  private readonly limits: Required<LimitOptions>
  private readonly alone: RateLimiter

  constructor(options: LimitOptions = {}, private redis: RedisCommand, private prefix: string, private failed: (e: unknown) => void) {
    this.limits = limitsOf(options)
    this.alone = new RateLimiter(options)
  }

  async take(key: string, ip: string | null): Promise<LimitHit | null> {
    const checks = checksFor(this.limits, key, ip)
    if (!checks.length) return null
    try {
      const keys = await Promise.all(checks.map(async c => `${this.prefix}limit:${await hash(c.id)}`))
      const [hit, ms] = await this.redis(['EVAL', TAKE, String(keys.length), ...keys, ...checks.flatMap(c => [String(c.limit), String(c.window)])]) as number[]
      return hit ? { retryAfter: retryAfter(ms), scope: checks[hit - 1].scope } : null
    } catch (e) {
      this.failed(e)
      return this.alone.take(key, ip)
    }
  }
}

export const isLoopback = (ip: string) => /^(::ffff:)?127\.|^\[?::1\]?$/i.test(ip.trim())

/** An IPv6 user usually owns a whole /64, so those addresses count as one client. */
export function clientOf(ip: string): string {
  const address = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  if (mapped) return mapped[1]
  if (!address.includes(':')) return address
  const [head, tail] = address.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left
  return `${groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

/**
 * The client's address behind `hops` trusted proxies. Each proxy appends the address it saw to X-Forwarded-For, so it is
 * read from the right: what stands further left can be made up by the client.
 */
export function forwardedIp(header: string | null, hops: number): string | null {
  const parts = (header ?? '').split(',').map(p => p.trim()).filter(Boolean)
  return parts[parts.length - hops] ?? null
}

function limit(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback
  // A typo must not silently turn the limit off.
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`Klavoz: limits.${name} must be a number, 0 or more.`)
  return Math.floor(value)
}
