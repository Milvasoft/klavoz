import type { ModelOption } from '@klavoz/protocol'
import { PRESETS, createKlavozServer } from '@klavoz/server'
import type { KlavozLogger, KlavozServer, LimitOptions, ProviderOptions, StoreOptions, UsageEvent } from '@klavoz/server'
import { decrypt } from './crypto.js'
import type { Project } from './store.js'

export interface TenantOptions {
  /** Cloud's own provider keys. */
  providers: ProviderOptions
  /** The models projects may choose, with their prices (the USD quota counts only priced models). */
  catalog: ModelOption[]
  /** Decrypts the projects' own keys; without it BYOK is off. */
  secretKey: Buffer | null
  /** Where each project's learned steps, limits and stats are kept. Default: memory. */
  storeFor?: (projectId: string) => StoreOptions | undefined
  limits?: LimitOptions | false
  trustProxy?: boolean | number
  logger: KlavozLogger
  /** Called by every instance for its project. */
  onUsage: (project: Project, usage: UsageEvent) => void
}

/** The providers a project may give its own key for: those that need only a key (not Azure or Bedrock, which need an address). */
export const BYOK_PROVIDERS = ['anthropic', ...Object.entries(PRESETS).filter(([, p]) => 'baseUrl' in p && p.baseUrl).map(([name]) => name)]

const providerOf = (modelId: string) => modelId.slice(0, modelId.indexOf('/'))

/** The providers a project runs with: Cloud's, with the project's own keys over them. */
export function projectProviders(project: Project, options: Pick<TenantOptions, 'providers' | 'secretKey'>, warn: (m: string) => void): ProviderOptions {
  const providers: ProviderOptions = { ...options.providers }
  const own = providers as Record<string, { apiKey: string; baseUrl?: string } | undefined>
  for (const [name, { sealed }] of Object.entries(project.byok ?? {})) {
    if (!options.secretKey) { warn(`project ${project.id}: its own ${name} key is ignored, KLAVOZ_CLOUD_SECRET_KEY is not set`); continue }
    try {
      own[name] = { ...own[name], apiKey: decrypt(options.secretKey, sealed, `${project.id}:${name}`) }
    } catch {
      warn(`project ${project.id}: its own ${name} key cannot be decrypted (another KLAVOZ_CLOUD_SECRET_KEY?)`)
    }
  }
  return providers
}

/** Providers that have a key: a catalog model of another one cannot run. */
export function usableProviders(providers: ProviderOptions): Set<string> {
  const names = new Set<string>()
  for (const [name, value] of Object.entries(providers)) {
    if (name === 'mock') { if (value) names.add('mock') }
    else if (name === 'compatible') for (const c of (value as ProviderOptions['compatible']) ?? []) names.add(c.name)
    else if (name === 'custom') for (const n of Object.keys(value ?? {})) names.add(n)
    else if ((value as { apiKey?: string } | undefined)?.apiKey) names.add(name)
  }
  return names
}

/** True when the project pays for this model itself. */
export const ownKey = (project: Project, modelId: string) => !!project.byok?.[providerOf(modelId)]

/** One Klavoz server per project, made on its first request and made again when the project changes. */
export class Tenants {
  private running = new Map<string, { version: number; server: KlavozServer }>()

  constructor(private options: TenantOptions) {}

  get size() { return this.running.size }

  server(project: Project): KlavozServer {
    const have = this.running.get(project.id)
    if (have && have.version === project.version) return have.server
    if (have) void have.server.flush()
    const server = this.build(project)
    this.running.set(project.id, { version: project.version, server })
    return server
  }

  /** The running instance, if any (for its stats). */
  peek(id: string): KlavozServer | undefined {
    return this.running.get(id)?.server
  }

  async drop(id: string): Promise<void> {
    const have = this.running.get(id)
    this.running.delete(id)
    await have?.server.flush()
  }

  async flush(): Promise<void> {
    await Promise.all([...this.running.values()].map(r => r.server.flush()))
  }

  private build(project: Project): KlavozServer {
    const o = this.options
    const tag = `[${project.id}] `
    const logger: KlavozLogger = { info: m => o.logger.info(tag + m), warn: m => o.logger.warn(tag + m) }
    const providers = projectProviders(project, o, logger.warn)
    const usable = usableProviders(providers)
    const available = o.catalog.filter(m => usable.has(providerOf(m.id)))
    const chosen = available.filter(m => m.id === project.models.chat || m.id === project.models.tour)
    const models = chosen.length ? chosen : available.slice(0, 1)
    const origins = project.allowedOrigins.includes('*') ? '*' : project.allowedOrigins
    return createKlavozServer({
      knowledge: project.knowledge,
      providers,
      models,
      defaultModel: project.models.chat,
      tourModel: project.models.tour,
      keys: { public: [project.publicKey] },
      allowedOrigins: origins,
      limits: o.limits,
      trustProxy: o.trustProxy,
      store: o.storeFor?.(project.id),
      logger,
      onUsage: usage => o.onUsage(project, usage)
    })
  }
}
