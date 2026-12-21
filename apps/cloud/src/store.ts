import type { AppPlace, GoalHint } from '@klavoz/protocol'
import type { RedisCommand } from '@klavoz/server'
import { JsonFile } from '@klavoz/server/node'
import { USAGE_FIELDS, emptyUsage } from './plans.js'
import type { Quota, Usage } from './plans.js'

export interface Project {
  id: string
  name: string
  /** A name from PLANS. */
  plan: string
  /** Over the plan's quota, field by field. */
  quota?: Quota
  /** Origins whose pages may call the project, such as https://app.example.com; "*" for any. Empty: none. */
  allowedOrigins: string[]
  /** Sent by the browser; not a secret. */
  publicKey: string
  /** The admin key is shown once and kept only as its SHA-256. */
  adminKeyHash: string
  knowledge: { app: { name: string; description: string }; goals?: GoalHint[]; places?: AppPlace[] }
  /** Model ids from the catalog: the chat's and the tour steps'. */
  models: { chat: string; tour: string }
  /** The project's own provider keys, by provider name, encrypted with KLAVOZ_CLOUD_SECRET_KEY. */
  byok?: Record<string, { sealed: string; hint: string }>
  /** Stopped by the operator: every request is refused. */
  disabled?: boolean
  createdAt: string
  updatedAt: string
  /** Goes up with every change; a running instance of an older version is rebuilt. */
  version: number
}

/** Where projects and their monthly usage are kept. */
export interface ProjectStore {
  ready: Promise<void>
  list(): Promise<Project[]>
  get(id: string): Promise<Project | null>
  byPublicKey(key: string): Promise<Project | null>
  byAdminKeyHash(hash: string): Promise<Project | null>
  /** Creates or replaces. */
  save(project: Project): Promise<void>
  remove(id: string): Promise<void>
  /** Adds to a month's usage and gives the totals after it. */
  addUsage(id: string, month: string, delta: Partial<Usage>): Promise<Usage>
  usage(id: string, month: string): Promise<Usage>
  flush(): Promise<void>
}

/** In memory, and in one JSON file when a path is given (read at start, written a second after a change). */
export class FileProjectStore implements ProjectStore {
  private projects = new Map<string, Project>()
  /** id → month → usage */
  private usages = new Map<string, Record<string, Usage>>()
  private file: JsonFile | null
  readonly ready: Promise<void>

  constructor(path?: string, warn: (msg: string) => void = () => undefined) {
    this.file = path ? new JsonFile(path, warn) : null
    this.file?.add('projects', () => [...this.projects.values()], saved => {
      for (const p of saved as Project[]) if (p?.id) this.projects.set(p.id, p)
    })
    this.file?.add('usage', () => Object.fromEntries(this.usages), saved => {
      for (const [id, months] of Object.entries(saved as Record<string, Record<string, Usage>>)) this.usages.set(id, months)
    })
    this.ready = this.file?.ready ?? Promise.resolve()
  }

  async list() { return [...this.projects.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }
  async get(id: string) { return this.projects.get(id) ?? null }
  async byPublicKey(key: string) { return [...this.projects.values()].find(p => p.publicKey === key) ?? null }
  async byAdminKeyHash(hash: string) { return [...this.projects.values()].find(p => p.adminKeyHash === hash) ?? null }

  async save(project: Project) {
    this.projects.set(project.id, project)
    this.file?.changed()
  }

  async remove(id: string) {
    this.projects.delete(id)
    this.usages.delete(id)
    this.file?.changed()
  }

  async addUsage(id: string, month: string, delta: Partial<Usage>) {
    const months = this.usages.get(id) ?? {}
    const u = months[month] ?? emptyUsage()
    for (const k of USAGE_FIELDS) u[k] += delta[k] ?? 0
    months[month] = u
    this.usages.set(id, months)
    this.file?.changed()
    return { ...u }
  }

  async usage(id: string, month: string) { return { ...emptyUsage(), ...this.usages.get(id)?.[month] } }
  async flush() { await this.file?.flush() }
}

// KEYS[1]: the month's hash. ARGV: field, amount, field, amount... Adds and answers the whole hash.
const ADD = `
for i = 1, #ARGV, 2 do
  if ARGV[i + 1] ~= '0' then redis.call('HINCRBYFLOAT', KEYS[1], ARGV[i], ARGV[i + 1]) end
end
redis.call('EXPIRE', KEYS[1], 40000000)
return redis.call('HGETALL', KEYS[1])`

/** How long a project read from Redis is reused; a change on another Cloud server shows after this. */
const CACHE_MS = 5000

/** Projects in Redis, shared by several Cloud servers. */
export class RedisProjectStore implements ProjectStore {
  private cache = new Map<string, { at: number; project: Project | null }>()
  readonly ready: Promise<void>

  constructor(private redis: RedisCommand, private prefix = 'klavoz-cloud:', private now: () => number = Date.now) {
    this.ready = Promise.resolve()
  }

  private k = (name: string) => `${this.prefix}${name}`

  async list() {
    const flat = (await this.redis(['HGETALL', this.k('projects')]) as string[] | null) ?? []
    const out: Project[] = []
    for (let i = 1; i < flat.length; i += 2) out.push(JSON.parse(flat[i]) as Project)
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async get(id: string) {
    const hit = this.cache.get(id)
    if (hit && this.now() - hit.at < CACHE_MS) return hit.project
    const text = await this.redis(['HGET', this.k('projects'), id]) as string | null
    const project = text ? JSON.parse(text) as Project : null
    this.cache.set(id, { at: this.now(), project })
    return project
  }

  async byPublicKey(key: string) {
    const id = await this.redis(['HGET', this.k('public-keys'), key]) as string | null
    return id ? this.get(id) : null
  }

  async byAdminKeyHash(hash: string) {
    const id = await this.redis(['HGET', this.k('admin-keys'), hash]) as string | null
    return id ? this.get(id) : null
  }

  async save(project: Project) {
    const old = await this.redis(['HGET', this.k('projects'), project.id]) as string | null
    const before = old ? JSON.parse(old) as Project : null
    await this.redis(['HSET', this.k('projects'), project.id, JSON.stringify(project)])
    await this.redis(['HSET', this.k('public-keys'), project.publicKey, project.id])
    await this.redis(['HSET', this.k('admin-keys'), project.adminKeyHash, project.id])
    if (before && before.publicKey !== project.publicKey) await this.redis(['HDEL', this.k('public-keys'), before.publicKey])
    if (before && before.adminKeyHash !== project.adminKeyHash) await this.redis(['HDEL', this.k('admin-keys'), before.adminKeyHash])
    this.cache.set(project.id, { at: this.now(), project })
  }

  async remove(id: string) {
    const p = await this.get(id)
    await this.redis(['HDEL', this.k('projects'), id])
    if (p) {
      await this.redis(['HDEL', this.k('public-keys'), p.publicKey])
      await this.redis(['HDEL', this.k('admin-keys'), p.adminKeyHash])
    }
    this.cache.delete(id)
  }

  async addUsage(id: string, month: string, delta: Partial<Usage>) {
    const args = USAGE_FIELDS.flatMap(k => [k, String(delta[k] ?? 0)])
    return toUsage(await this.redis(['EVAL', ADD, '1', this.k(`usage:${id}:${month}`), ...args]) as string[])
  }

  async usage(id: string, month: string) {
    return toUsage(await this.redis(['HGETALL', this.k(`usage:${id}:${month}`)]) as string[] | null)
  }

  async flush() { /* everything is in Redis already */ }
}

function toUsage(flat: string[] | null): Usage {
  const u = emptyUsage()
  for (let i = 0; i + 1 < (flat?.length ?? 0); i += 2) {
    const k = flat![i] as keyof Usage
    if (k in u) u[k] = Number(flat![i + 1]) || 0
  }
  return u
}
