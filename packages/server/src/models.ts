import type { ModelOption } from '@klavoz/protocol'
import { anthropicProvider } from './providers/anthropic.js'
import { mockProvider } from './providers/mock.js'
import { openaiProvider } from './providers/openai.js'
import { preset, presetNames } from './providers/presets.js'
import type { PresetName } from './providers/presets.js'
import type { KlavozProvider } from './providers/types.js'

/** The providers known by name (gemini, mistral, groq, azure...) take their key; azure and bedrock also their baseUrl. */
export interface ProviderOptions extends Partial<Record<PresetName, { apiKey: string; baseUrl?: string }>> {
  anthropic?: { apiKey: string; baseUrl?: string }
  /** OpenAI-compatible servers, such as { name: 'ollama', baseUrl: 'http://localhost:11434/v1' }. */
  compatible?: Array<{ name: string; baseUrl: string; apiKey?: string }>
  /** The deterministic mock model (mock/mock), no key needed. */
  mock?: boolean
  /** Your own providers, keyed by the prefix of their model ids. */
  custom?: Record<string, KlavozProvider>
}

export interface ResolvedModel {
  option: ModelOption
  provider: KlavozProvider
  /** The provider's own model name. */
  model: string
}

const ANTHROPIC_DEFAULTS: Array<[string, string]> = [
  ['claude-haiku-5-5', 'Claude Haiku 5.5'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
  ['claude-opus-5-5', 'Claude Opus 5.5']
]

/** The providers whose keys are in the environment, as klavoz-server reads them. */
export function providersFromEnv(vars: Record<string, string | undefined>): ProviderOptions {
  const read = (name: string) => vars[name]?.trim() || undefined
  const found: ProviderOptions = {}
  const anthropic = read('ANTHROPIC_API_KEY')
  if (anthropic) found.anthropic = { apiKey: anthropic, baseUrl: read('ANTHROPIC_BASE_URL') }
  for (const name of presetNames) {
    const apiKey = preset(name).env.map(read).find(Boolean)
    if (apiKey) found[name] = { apiKey, baseUrl: read(`${name.toUpperCase()}_BASE_URL`) ?? ownUrl(name, read) }
  }
  const url = read('KLAVOZ_COMPATIBLE_URL')
  if (url) found.compatible = [{ name: read('KLAVOZ_COMPATIBLE_NAME') ?? 'ollama', baseUrl: url, apiKey: read('KLAVOZ_COMPATIBLE_KEY') }]
  return found
}

function ownUrl(name: PresetName, read: (name: string) => string | undefined): string | undefined {
  if (name === 'azure') {
    const endpoint = read('AZURE_OPENAI_ENDPOINT')?.replace(/\/+$/, '')
    return endpoint && (/\/v1$/.test(endpoint) ? endpoint : `${endpoint}/openai/v1`)
  }
  if (name === 'bedrock') {
    const region = read('AWS_REGION') ?? read('AWS_DEFAULT_REGION')
    return region && `https://bedrock-mantle.${region}.api.aws/v1`
  }
  return undefined
}

export function buildProviders(options: ProviderOptions = {}, warn: (msg: string) => void): Map<string, KlavozProvider> {
  const providers = new Map<string, KlavozProvider>()
  if (options.anthropic?.apiKey) providers.set('anthropic', anthropicProvider(options.anthropic))
  for (const name of presetNames) {
    const given = options[name]
    if (!given?.apiKey) continue
    const { baseUrl, maxTokensField, effort, keyHeader } = preset(name)
    const url = given.baseUrl ?? baseUrl
    if (!url) { warn(`Klavoz: skipped ${name}: it needs your own baseUrl.`); continue }
    providers.set(name, openaiProvider({ name, apiKey: given.apiKey, baseUrl: url, maxTokensField, effort, keyHeader }))
  }
  for (const c of options.compatible ?? []) {
    const name = c?.name?.trim()
    if (!name || !c.baseUrl || name.includes('/') || providers.has(name) || name === 'mock') {
      warn(`Klavoz: skipped the compatible provider "${name ?? ''}" (needs a unique name without "/" and a baseUrl).`)
      continue
    }
    providers.set(name, openaiProvider({ name, baseUrl: c.baseUrl, apiKey: c.apiKey }))
  }
  for (const [name, provider] of Object.entries(options.custom ?? {})) {
    if (name.includes('/')) { warn(`Klavoz: skipped the custom provider "${name}" (no "/" in names).`); continue }
    providers.set(name, provider)
  }
  if (options.mock) providers.set('mock', mockProvider())
  return providers
}

/** The offered models: the given ones whose provider is configured, else defaults from the providers. */
export function buildModels(given: ModelOption[] | undefined, providers: Map<string, KlavozProvider>, warn: (msg: string) => void): ModelOption[] {
  const models: ModelOption[] = []
  const seen = new Set<string>()
  const add = (m: ModelOption) => { if (!seen.has(m.id)) { seen.add(m.id); models.push(m) } }

  for (const m of given ?? []) {
    const [provider, model] = split(m?.id ?? '')
    if (!provider || !model) { warn(`Klavoz: skipped the model "${m?.id ?? ''}" (ids are provider/model).`); continue }
    if (!providers.has(provider)) { warn(`Klavoz: skipped the model ${m.id}: the provider "${provider}" is not configured.`); continue }
    const fixed = m.temperature === false || (provider === 'anthropic' && ANTHROPIC_DEFAULTS.some(([id]) => id === model))
    add({ id: m.id, label: m.label || model, provider, ...(fixed ? { temperature: false as const } : {}), ...(validPrice(m.price) ? { price: { input: m.price!.input, output: m.price!.output } } : {}) })
  }
  if (models.length) return models

  for (const name of providers.keys()) {
    if (name === 'anthropic') for (const [id, label] of ANTHROPIC_DEFAULTS) add({ id: `anthropic/${id}`, label, provider: 'anthropic', temperature: false })
    else if (name === 'mock') add({ id: 'mock/mock', label: 'Mock (no model)', provider: 'mock' })
    else warn(`Klavoz: the provider "${name}" has no models; list them in models or KLAVOZ_MODELS (ids like ${name}/<model>).`)
  }
  return models
}

export function resolveModel(id: string, models: ModelOption[], providers: Map<string, KlavozProvider>): ResolvedModel | null {
  const option = models.find(m => m.id === id)
  if (!option) return null
  const [providerName, model] = split(id)
  const provider = providers.get(providerName)
  return provider && model ? { option, provider, model } : null
}

/** One model for a tool of your own, from the same settings as the server: the named one, else the providers' first default. */
export function openModel(id: string | undefined, options: ProviderOptions): ResolvedModel {
  const warnings: string[] = []
  const warn = (msg: string) => { warnings.push(msg) }
  const providers = buildProviders(options, warn)
  if (!providers.size) throw new Error(`no model provider: set ANTHROPIC_API_KEY or another provider's key in the environment${warnings.length ? ` (${warnings.join(' ')})` : ''}`)
  if (id && !providers.has(split(id)[0])) throw new Error(`the model ${id} needs the provider "${split(id)[0]}"; configured: ${[...providers.keys()].join(', ')}`)
  const models = buildModels(id ? [{ id, label: id, provider: split(id)[0] }] : undefined, providers, warn)
  const found = models[0] && (!id || models[0].id === id) ? resolveModel(models[0].id, models, providers) : null
  if (!found) throw new Error(`name a model as provider/model, such as ${[...providers.keys()][0]}/<model>`)
  return found
}

/** USD from the model's price per million tokens; null without a price or tokens. */
export function costOf(option: ModelOption, inputTokens: number | null, outputTokens: number | null): number | null {
  if (!option.price || (inputTokens === null && outputTokens === null)) return null
  return ((inputTokens ?? 0) * option.price.input + (outputTokens ?? 0) * option.price.output) / 1_000_000
}

function split(id: string): [string, string] {
  const i = id.indexOf('/')
  return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)]
}

const validPrice = (p: ModelOption['price']) =>
  !!p && typeof p.input === 'number' && typeof p.output === 'number' && p.input >= 0 && p.output >= 0
