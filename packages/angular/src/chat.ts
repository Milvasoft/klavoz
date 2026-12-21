import type { ChatSettings, KlavozTheme, ModelOption } from 'klavoz'

/** One entry of the thread. A tour chip is shown, never sent to the model. */
export interface ChatItem {
  id: string
  role: 'user' | 'assistant' | 'tour'
  content: string
  error?: boolean
}

export const uid = () => Math.random().toString(36).slice(2, 10)

export function load<T>(storage: () => Storage, key: string, fallback: T): T {
  try {
    const raw = storage().getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
export function store(storage: () => Storage, key: string, value: unknown) {
  try { storage().setItem(key, JSON.stringify(value)) } catch { /* private mode or full */ }
}
export const session = () => sessionStorage
export const local = () => localStorage

/** Drops unset settings so the server uses its defaults. */
export function clean(settings: ChatSettings): ChatSettings | undefined {
  const out: ChatSettings = {}
  if (settings.model) out.model = settings.model
  if (typeof settings.temperature === 'number') out.temperature = settings.temperature
  if (typeof settings.maxTokens === 'number' && settings.maxTokens > 0) out.maxTokens = settings.maxTokens
  return Object.keys(out).length ? out : undefined
}

export function price(model: ModelOption): string {
  return model.price ? ` · $${model.price.input}/$${model.price.output} per 1M` : ''
}

/** The theme as the CSS variables of the chat. */
export function themeVars(theme?: KlavozTheme): Record<string, string> {
  const v: Record<string, string> = {}
  if (theme?.accent) v['--klz-accent'] = theme.accent
  if (theme?.radius != null) v['--klz-radius'] = `${theme.radius}px`
  if (theme?.font) v['--klz-font'] = theme.font
  return v
}
