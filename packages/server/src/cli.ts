#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parsePlaces } from '@klavoz/protocol'
import type { AppKnowledge, AppPlace, ModelOption } from '@klavoz/protocol'
import { checkPlaces, readCode } from './check.js'
import { createKlavozServer } from './server.js'
import type { KlavozServerOptions } from './server.js'
import type { LimitOptions } from './limits.js'
import type { ReplayOptions } from './replay.js'
import type { StoreOptions } from './store.js'
import { providersFromEnv } from './models.js'
import type { ProviderOptions } from './models.js'
import { PRESETS } from './providers/presets.js'
import { serve } from './node.js'

interface ConfigFile {
  app?: AppKnowledge['app']
  goals?: AppKnowledge['goals']
  /** The app's map: the list itself, or the path of its file from this config. */
  places?: AppPlace[] | string
  knowledge?: AppKnowledge
  models?: ModelOption[]
  /** OpenAI-compatible servers; apiKeyEnv is the name of the environment variable with the key. */
  compatible?: Array<{ name: string; baseUrl: string; apiKeyEnv?: string }>
  defaultModel?: string
  tourModel?: string
  keys?: { public?: string[]; admin?: string[] }
  allowedOrigins?: string[] | '*'
  basePath?: string
  statsFile?: string
  store?: StoreOptions
  limits?: LimitOptions | false
  replay?: ReplayOptions | false
  trustProxy?: boolean | number
  goalLog?: boolean
  /** Where "write to support" messages are POSTed. */
  handoffWebhook?: string
}

const HELP = `klavoz-server: the Klavoz tour and chat server

Usage: klavoz-server [--config klavoz.config.json] [--port 8787] [--host 0.0.0.0]
       klavoz-server check [--map klavoz.map.json] [--src src] [--strict]

check compares the app's map with the data-tour tags in its code, and ends with 1 when a tour would go wrong
(--strict: also when a tag is not in the map).

Config file (default ./klavoz.config.json): app, goals, places (the map, or the path of its file), models, defaultModel, tourModel,
compatible (OpenAI-compatible servers: name, baseUrl, apiKeyEnv), keys, allowedOrigins, basePath, statsFile,
limits (perMinute, perDay, perKeyPerDay), replay (minTours, maxAgeDays, or false), trustProxy,
store (where learned steps, limits and stats are kept: "memory", { "file": "klavoz.data.json" } or { "redis": "redis://..." }).
Keys (the provider's name starts its model ids): anthropic ANTHROPIC_API_KEY,
${Object.entries(PRESETS).map(([name, p]) => `${name} ${p.env[0]}`).join(', ').replace(/(.{80,110}?,) /g, '$1\n')}.
azure also needs AZURE_OPENAI_ENDPOINT, bedrock AWS_REGION. <NAME>_BASE_URL changes an address.
Models: KLAVOZ_MODELS=openai/<model>,groq/<model> (the first is the chat's default), KLAVOZ_TOUR_MODEL.
Environment: KLAVOZ_COMPATIBLE_URL,
KLAVOZ_COMPATIBLE_NAME (default ollama), KLAVOZ_COMPATIBLE_KEY, KLAVOZ_PUBLIC_KEYS, KLAVOZ_ADMIN_KEYS (comma separated),
KLAVOZ_MOCK=1, KLAVOZ_PORT, KLAVOZ_HOST, KLAVOZ_STATS_FILE, KLAVOZ_REPLAY=0 (off),
KLAVOZ_STORE_FILE, or KLAVOZ_REDIS_URL with KLAVOZ_REDIS_PREFIX (default klavoz:),
KLAVOZ_LIMIT_PER_MINUTE, KLAVOZ_LIMIT_PER_DAY, KLAVOZ_LIMIT_PER_KEY_PER_DAY (0 is off), KLAVOZ_TRUST_PROXY (number of proxies),
KLAVOZ_GOAL_LOG=0 (no report of asked questions), KLAVOZ_HANDOFF_WEBHOOK (where "write to support" messages go).`

function arg(name: string): string | undefined {
  const argv = process.argv.slice(2)
  const i = argv.findIndex(a => a === `--${name}` || a.startsWith(`--${name}=`))
  if (i < 0) return undefined
  const a = argv[i]
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[i + 1]
}

const env = (name: string) => process.env[name]?.trim() || undefined
const list = (v?: string) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)

function fail(message: string): never {
  console.error(`klavoz-server: ${message}`)
  process.exit(1)
}

function readMap(path: string): AppPlace[] {
  try { return parsePlaces(JSON.parse(readFileSync(path, 'utf8'))) } catch (e) { return fail(`${path}: ${e instanceof Error ? e.message : String(e)}`) }
}

function check() {
  const src = resolve(arg('src') ?? 'src')
  if (!existsSync(src)) fail(`no folder at ${src}; give the app's source with --src`)
  const places = readMap(resolve(arg('map') ?? 'klavoz.map.json'))
  const { errors, warnings, tags } = checkPlaces(places, readCode(src))
  for (const e of errors) console.error(`error  ${e}`)
  for (const w of warnings) console.warn(`warn   ${w}`)
  console.log(`${places.length} places, ${tags} tags in the code, ${errors.length} errors, ${warnings.length} warnings`)
  if (errors.length || (process.argv.includes('--strict') && warnings.length)) process.exitCode = 1
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(HELP)
    return
  }
  if (process.argv[2] === 'check') return check()

  const explicit = arg('config')
  const path = resolve(explicit ?? 'klavoz.config.json')
  let config: ConfigFile = {}
  if (existsSync(path)) {
    try { config = JSON.parse(readFileSync(path, 'utf8')) as ConfigFile } catch (e) { fail(`could not read ${path}: ${e instanceof Error ? e.message : String(e)}`) }
    console.log(`Config: ${path}`)
  } else if (explicit) fail(`no config file at ${path}`)
  else console.log('No klavoz.config.json here; running without app knowledge.')

  const places = typeof config.places === 'string' ? readMap(resolve(dirname(path), config.places)) : config.places
  const known: AppKnowledge | undefined = config.knowledge ?? (config.app ? { app: config.app, goals: config.goals } : undefined)
  if (places && !known) fail('the config has places but no app (name and description)')
  const knowledge = known && places ? { ...known, places } : known

  const providers: ProviderOptions = providersFromEnv(process.env)
  for (const c of config.compatible ?? []) {
    (providers.compatible ??= []).push({ name: c.name, baseUrl: c.baseUrl, apiKey: c.apiKeyEnv ? env(c.apiKeyEnv) : undefined })
  }
  const mock = env('KLAVOZ_MOCK') === '1' || env('KLAVOZ_MOCK') === 'true'
  const real = Object.keys(providers)
  if (mock) {
    console.warn('KLAVOZ_MOCK is set: using the mock model.')
    for (const name of real) delete providers[name as keyof ProviderOptions]
    providers.mock = true
  } else if (!real.length) {
    console.warn('No provider key found (such as ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY): using the mock model.')
    providers.mock = true
  }

  const named = list(env('KLAVOZ_MODELS'))
  const models: ModelOption[] | undefined = named.length
    ? named.map(id => config.models?.find(m => m.id === id) ?? { id, label: id.slice(id.indexOf('/') + 1), provider: id.slice(0, id.indexOf('/')) })
    : config.models
  if (!mock && real.length && !providers.anthropic && !models?.length) {
    fail(`found a key for ${real.join(', ')}; now name the models to offer, such as KLAVOZ_MODELS=${providers.compatible ? providers.compatible[0].name : real[0]}/<model> (or "models" in the config)`)
  }

  const keys = {
    public: [...(config.keys?.public ?? []), ...list(env('KLAVOZ_PUBLIC_KEYS'))],
    admin: [...(config.keys?.admin ?? []), ...list(env('KLAVOZ_ADMIN_KEYS'))]
  }

  const number = (name: string) => {
    const v = env(name)
    if (v === undefined) return undefined
    if (!/^\d+$/.test(v)) fail(`${name} must be a whole number, not ${v}`)
    return Number(v)
  }
  const fromEnv: LimitOptions = {}
  const perMinute = number('KLAVOZ_LIMIT_PER_MINUTE')
  const perDay = number('KLAVOZ_LIMIT_PER_DAY')
  const perKeyPerDay = number('KLAVOZ_LIMIT_PER_KEY_PER_DAY')
  if (perMinute !== undefined) fromEnv.perMinute = perMinute
  if (perDay !== undefined) fromEnv.perDay = perDay
  if (perKeyPerDay !== undefined) fromEnv.perKeyPerDay = perKeyPerDay
  const limits = config.limits === false && !Object.keys(fromEnv).length ? false : { ...(config.limits || {}), ...fromEnv }

  const file = env('KLAVOZ_STORE_FILE')
  const redis = env('KLAVOZ_REDIS_URL')
  if (file && redis) fail('set KLAVOZ_STORE_FILE or KLAVOZ_REDIS_URL, not both')
  const store: StoreOptions | undefined = redis ? { redis, prefix: env('KLAVOZ_REDIS_PREFIX') } : file ? { file } : config.store

  const options: KlavozServerOptions = {
    store,
    limits,
    replay: ['0', 'false'].includes(env('KLAVOZ_REPLAY') ?? '') ? false : config.replay,
    trustProxy: number('KLAVOZ_TRUST_PROXY') ?? config.trustProxy,
    knowledge,
    providers,
    models,
    defaultModel: named[0] ?? config.defaultModel,
    tourModel: env('KLAVOZ_TOUR_MODEL') ?? config.tourModel,
    keys,
    allowedOrigins: config.allowedOrigins ?? '*',
    basePath: config.basePath,
    statsFile: env('KLAVOZ_STATS_FILE') ?? config.statsFile,
    goalLog: ['0', 'false'].includes(env('KLAVOZ_GOAL_LOG') ?? '') ? false : config.goalLog,
    ...(env('KLAVOZ_HANDOFF_WEBHOOK') ?? config.handoffWebhook ? { handoff: { webhook: (env('KLAVOZ_HANDOFF_WEBHOOK') ?? config.handoffWebhook)! } } : {})
  }
  const server = createKlavozServer(options)

  const port = Number(arg('port') ?? env('KLAVOZ_PORT') ?? 8787)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`bad port ${arg('port') ?? env('KLAVOZ_PORT')}`)
  const host = arg('host') ?? env('KLAVOZ_HOST')
  const http = await serve(server, { port, host })

  const cfg = server.config()
  const shown = host && host !== '0.0.0.0' && host !== '::' ? host : 'localhost'
  console.log(`Klavoz server on http://${shown}:${port}${options.basePath ?? ''}`)
  console.log(`Store: ${typeof store !== 'object' ? 'memory' : 'file' in store ? store.file : 'Redis'}`)
  console.log(`Models: ${cfg.models.map(m => m.id).join(', ')} (chat ${cfg.defaultModel}, tour ${cfg.tourModel})`)
  if (!keys.public.length && !keys.admin.length) console.warn('No keys configured: every route is open (fine for development).')

  const stop = async () => {
    http.close()
    await server.flush()
    process.exit(0)
  }
  process.on('SIGINT', () => { void stop() })
  process.on('SIGTERM', () => { void stop() })
}

main().catch(e => fail(e instanceof Error ? e.message : String(e)))
