import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelOption } from '@klavoz/protocol'
import { providersFromEnv } from '@klavoz/server'
import type { ProviderOptions, StoreOptions } from '@klavoz/server'
import { redisClient } from '@klavoz/server/node'
import type { CloudOptions } from './cloud.js'
import { secretKey } from './crypto.js'
import { FileProjectStore, RedisProjectStore } from './store.js'

type Env = Record<string, string | undefined>

/** The models offered when KLAVOZ_CLOUD_MODELS is not set: without prices, so only the step and chat quotas count. */
function defaultCatalog(providers: ProviderOptions): ModelOption[] {
  const out: ModelOption[] = []
  if (providers.anthropic) {
    out.push({ id: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic' })
    out.push({ id: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic' })
  }
  if (providers.mock) out.push({ id: 'mock/mock', label: 'Mock (no model)', provider: 'mock', price: { input: 1, output: 5 } })
  return out
}

/** A list of { id, label, price? } (price in USD per million tokens, input and output). */
export function readCatalog(text: string): ModelOption[] {
  const list = JSON.parse(text) as Array<Partial<ModelOption>>
  if (!Array.isArray(list)) throw new Error('KLAVOZ_CLOUD_MODELS: the file must hold a list of models')
  return list.map((m, i) => {
    if (typeof m?.id !== 'string' || !m.id.includes('/')) throw new Error(`KLAVOZ_CLOUD_MODELS: model ${i + 1} needs an id like anthropic/claude-haiku-5-5`)
    return { ...m, id: m.id, label: m.label ?? m.id, provider: m.id.slice(0, m.id.indexOf('/')) } as ModelOption
  })
}

/** Klavoz Cloud's options from its environment; see the README for each variable. */
export function cloudFromEnv(env: Env, warn: (m: string) => void = console.warn): CloudOptions & { port: number; host?: string } {
  const read = (name: string) => env[name]?.trim() || undefined
  const providers = providersFromEnv(env)
  const mock = ['1', 'true'].includes(read('KLAVOZ_MOCK') ?? '')
  if (mock) providers.mock = true
  if (!Object.keys(providers).length) {
    warn('Klavoz Cloud: no provider key (such as ANTHROPIC_API_KEY); using the mock model. Projects can still bring their own key.')
    providers.mock = true
  }

  const catalogFile = read('KLAVOZ_CLOUD_MODELS')
  const catalog = catalogFile ? readCatalog(readFileSync(catalogFile, 'utf8')) : defaultCatalog(providers)
  if (!catalog.some(m => m.price)) warn('Klavoz Cloud: no model has a price, so the USD quotas count nothing. List the models with prices in KLAVOZ_CLOUD_MODELS.')

  const dataDir = read('KLAVOZ_CLOUD_DATA') ?? 'data'
  const redisUrl = read('KLAVOZ_REDIS_URL')
  const prefix = read('KLAVOZ_REDIS_PREFIX') ?? 'klavoz-cloud:'
  const redis = redisUrl ? redisClient(redisUrl) : null
  const store = redis ? new RedisProjectStore(redis, prefix) : new FileProjectStore(join(dataDir, 'projects.json'), warn)
  const storeFor = (id: string): StoreOptions => redis ? { redis, prefix: `${prefix}p:${id}:` } : { file: join(dataDir, 'projects', `${id}.json`) }

  const operatorToken = read('KLAVOZ_CLOUD_OPERATOR_TOKEN')
  if (!operatorToken) warn('Klavoz Cloud: KLAVOZ_CLOUD_OPERATOR_TOKEN is not set: nobody can create projects in the console.')
  else if (operatorToken.length < 24) throw new Error('Klavoz Cloud: KLAVOZ_CLOUD_OPERATOR_TOKEN must be at least 24 characters.')
  const key = secretKey(read('KLAVOZ_CLOUD_SECRET_KEY'))
  if (!key) warn('Klavoz Cloud: KLAVOZ_CLOUD_SECRET_KEY is not set: projects cannot bring their own provider key.')

  const trust = read('KLAVOZ_TRUST_PROXY')
  return {
    store,
    providers,
    catalog,
    secretKey: key,
    operatorToken,
    publicUrl: read('KLAVOZ_CLOUD_URL'),
    storeFor,
    trustProxy: trust ? Number(trust) : undefined,
    sdkFile: read('KLAVOZ_CLOUD_SDK_FILE'),
    port: Number(read('KLAVOZ_PORT') ?? 8788),
    host: read('KLAVOZ_HOST')
  }
}
