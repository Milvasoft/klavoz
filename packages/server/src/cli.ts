#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AppKnowledge, ModelOption } from '@klavoz/protocol'
import { createKlavozServer } from './server.js'
import type { KlavozServerOptions } from './server.js'
import type { LimitOptions } from './limits.js'
import type { ProviderOptions } from './models.js'
import { serve } from './node.js'

interface ConfigFile {
  app?: AppKnowledge['app']
  goals?: AppKnowledge['goals']
  knowledge?: AppKnowledge
  models?: ModelOption[]
  defaultModel?: string
  tourModel?: string
  keys?: { public?: string[]; admin?: string[] }
  allowedOrigins?: string[] | '*'
  basePath?: string
  statsFile?: string
  limits?: LimitOptions | false
  trustProxy?: boolean | number
}

const HELP = `klavoz-server: the Klavoz tour and chat server

Usage: klavoz-server [--config klavoz.config.json] [--port 8787] [--host 0.0.0.0]

Config file (default ./klavoz.config.json): app, goals, models, defaultModel, tourModel, keys, allowedOrigins, basePath, statsFile,
limits (perMinute, perDay, perKeyPerDay), trustProxy.
Environment: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, OPENAI_API_KEY, OPENAI_BASE_URL, KLAVOZ_COMPATIBLE_URL,
KLAVOZ_COMPATIBLE_NAME (default ollama), KLAVOZ_COMPATIBLE_KEY, KLAVOZ_PUBLIC_KEYS, KLAVOZ_ADMIN_KEYS (comma separated),
KLAVOZ_MOCK=1, KLAVOZ_PORT, KLAVOZ_HOST, KLAVOZ_STATS_FILE,
KLAVOZ_LIMIT_PER_MINUTE, KLAVOZ_LIMIT_PER_DAY, KLAVOZ_LIMIT_PER_KEY_PER_DAY (0 is off), KLAVOZ_TRUST_PROXY (number of proxies).`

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

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(HELP)
    return
  }

  const explicit = arg('config')
  const path = resolve(explicit ?? 'klavoz.config.json')
  let config: ConfigFile = {}
  if (existsSync(path)) {
    try { config = JSON.parse(readFileSync(path, 'utf8')) as ConfigFile } catch (e) { fail(`could not read ${path}: ${e instanceof Error ? e.message : String(e)}`) }
    console.log(`Config: ${path}`)
  } else if (explicit) fail(`no config file at ${path}`)
  else console.log('No klavoz.config.json here; running without app knowledge.')

  const knowledge: AppKnowledge | undefined = config.knowledge ?? (config.app ? { app: config.app, goals: config.goals } : undefined)

  const providers: ProviderOptions = {}
  const anthropicKey = env('ANTHROPIC_API_KEY')
  if (anthropicKey) providers.anthropic = { apiKey: anthropicKey, baseUrl: env('ANTHROPIC_BASE_URL') }
  const openaiKey = env('OPENAI_API_KEY')
  if (openaiKey) providers.openai = { apiKey: openaiKey, baseUrl: env('OPENAI_BASE_URL') }
  const compatibleUrl = env('KLAVOZ_COMPATIBLE_URL')
  if (compatibleUrl) providers.compatible = [{ name: env('KLAVOZ_COMPATIBLE_NAME') ?? 'ollama', baseUrl: compatibleUrl, apiKey: env('KLAVOZ_COMPATIBLE_KEY') }]
  const mock = env('KLAVOZ_MOCK') === '1' || env('KLAVOZ_MOCK') === 'true'
  if (mock || (!anthropicKey && !openaiKey && !compatibleUrl)) {
    if (!mock) console.warn('No provider key found (ANTHROPIC_API_KEY, OPENAI_API_KEY or KLAVOZ_COMPATIBLE_URL): using the mock model.')
    else console.warn('KLAVOZ_MOCK is set: using the mock model.')
    providers.mock = true
    if (mock) { delete providers.anthropic; delete providers.openai; delete providers.compatible }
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

  const options: KlavozServerOptions = {
    limits,
    trustProxy: number('KLAVOZ_TRUST_PROXY') ?? config.trustProxy,
    knowledge,
    providers,
    models: config.models,
    defaultModel: config.defaultModel,
    tourModel: config.tourModel,
    keys,
    allowedOrigins: config.allowedOrigins ?? '*',
    basePath: config.basePath,
    statsFile: env('KLAVOZ_STATS_FILE') ?? config.statsFile
  }
  const server = createKlavozServer(options)

  const port = Number(arg('port') ?? env('KLAVOZ_PORT') ?? 8787)
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`bad port ${arg('port') ?? env('KLAVOZ_PORT')}`)
  const host = arg('host') ?? env('KLAVOZ_HOST')
  const http = await serve(server, { port, host })

  const cfg = server.config()
  const shown = host && host !== '0.0.0.0' && host !== '::' ? host : 'localhost'
  console.log(`Klavoz server on http://${shown}:${port}${options.basePath ?? ''}`)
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
