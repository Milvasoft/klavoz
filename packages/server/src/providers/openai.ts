import { ProviderError, adaptivePost, num, parseJson, readSse, thinkingFilter, toolInput, trimSlash, withoutThinking } from './types.js'
import type { Completion, CompleteRequest, KlavozProvider, StreamChunk, StreamRequest } from './types.js'

export interface OpenAIOptions {
  /** Provider name, the prefix of its model ids: openai, ollama... */
  name?: string
  apiKey?: string
  /** Default https://api.openai.com/v1 */
  baseUrl?: string
  /** OpenAI itself wants max_completion_tokens; most compatible servers want max_tokens (the default off OpenAI). */
  maxTokensField?: 'max_tokens' | 'max_completion_tokens'
  /** Send reasoning_effort, for providers that know it. Default: only OpenAI itself. */
  effort?: boolean
  /** The header of the key. Default: Authorization with a bearer token. */
  keyHeader?: string
}

/** Message content is a string, or parts of which only the text ones are the answer (Mistral's thinking models). */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(p => (p?.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('')
}

/** OpenAI Chat Completions, and any server that speaks it (Ollama at http://localhost:11434/v1, vLLM, LM Studio, OpenRouter...). */
export function openaiProvider(options: OpenAIOptions = {}): KlavozProvider {
  const name = options.name ?? 'openai'
  const base = trimSlash(options.baseUrl ?? 'https://api.openai.com/v1')
  const maxField = options.maxTokensField ?? (name === 'openai' ? 'max_completion_tokens' : 'max_tokens')
  const headers = (): Record<string, string> => !options.apiKey ? {}
    : options.keyHeader ? { [options.keyHeader]: options.apiKey } : { authorization: `Bearer ${options.apiKey}` }
  const effort = options.effort ?? name === 'openai'
  const url = `${base}/chat/completions`
  const post = adaptivePost(name, () => url, headers)

  return {
    name,

    async complete(request: CompleteRequest): Promise<Completion> {
      const body: Record<string, unknown> = {
        model: request.model,
        messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.prompt }],
        [maxField]: request.maxTokens
      }
      if (request.temperature !== undefined) body.temperature = request.temperature
      // Only where it is known: a compatible server may ignore an unknown field or refuse it in its own words.
      if (request.effort && effort) body.reasoning_effort = request.effort
      if (request.json) body.response_format = { type: 'json_object' }
      const response = await post(body, request.signal)
      const answer = await response.json() as {
        choices?: Array<{ message?: { content?: unknown } }>
        usage?: { prompt_tokens?: number; completion_tokens?: number }
        model?: string
      }
      return {
        text: withoutThinking(textOf(answer.choices?.[0]?.message?.content)),
        inputTokens: num(answer.usage?.prompt_tokens),
        outputTokens: num(answer.usage?.completion_tokens),
        model: answer.model ?? request.model
      }
    },

    async *stream(request: StreamRequest): AsyncGenerator<StreamChunk> {
      const body: Record<string, unknown> = {
        model: request.model,
        messages: [{ role: 'system', content: request.system }, ...request.messages.map(m => ({ role: m.role, content: m.content }))],
        stream: true,
        stream_options: { include_usage: true },
        [maxField]: request.maxTokens ?? 1024
      }
      if (request.temperature !== undefined) body.temperature = request.temperature
      if (request.tools?.length) body.tools = request.tools.map(t => t.openai)
      const response = await post(body, request.signal)

      let inputTokens: number | null = null
      let outputTokens: number | null = null
      const calls = new Map<number, { name: string; args: string }>()
      const visible = thinkingFilter()
      function* flush(): Generator<StreamChunk> {
        for (const [, call] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
          if (call.name) yield { type: 'tool', name: call.name, input: toolInput(call.args) }
        }
        calls.clear()
      }

      for await (const { data } of readSse(response.body)) {
        if (data.trim() === '[DONE]') break
        const chunk = parseJson(data) as Record<string, any> | undefined
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.error) throw new ProviderError(`${name}: ${chunk.error.message ?? 'stream error'}`)
        if (chunk.usage) {
          inputTokens = num(chunk.usage.prompt_tokens) ?? inputTokens
          outputTokens = num(chunk.usage.completion_tokens) ?? outputTokens
        }
        const choice = chunk.choices?.[0]
        if (!choice) continue
        const delta = choice.delta ?? {}
        const text = visible(textOf(delta.content))
        if (text) yield { type: 'delta', text }
        for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
          const index = typeof call.index === 'number' ? call.index : 0
          const entry = calls.get(index) ?? { name: '', args: '' }
          if (call.function?.name) entry.name += String(call.function.name)
          if (call.function?.arguments) entry.args += String(call.function.arguments)
          calls.set(index, entry)
        }
        if (choice.finish_reason) yield* flush()
      }
      yield* flush()
      yield { type: 'usage', inputTokens, outputTokens }
    }
  }
}
