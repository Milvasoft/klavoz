import { ProviderError, adaptivePost, env, num, parseJson, readSse, toolInput, trimSlash } from './types.js'
import type { Completion, CompleteRequest, KlavozProvider, StreamChunk, StreamRequest } from './types.js'

export interface AnthropicOptions {
  apiKey: string
  /** Default: ANTHROPIC_BASE_URL, else https://api.anthropic.com */
  baseUrl?: string
}

/** Anthropic Messages API over plain fetch. */
export function anthropicProvider(options: AnthropicOptions): KlavozProvider {
  const url = () => `${trimSlash(options.baseUrl ?? env('ANTHROPIC_BASE_URL') ?? 'https://api.anthropic.com')}/v1/messages`
  const headers = () => ({ 'x-api-key': options.apiKey, 'anthropic-version': '2023-06-01' })

  const post = adaptivePost('anthropic', url, headers)

  return {
    name: 'anthropic',

    async complete(request: CompleteRequest): Promise<Completion> {
      const body: Record<string, unknown> = {
        model: request.model,
        max_tokens: request.maxTokens,
        // The instructions are the same for every step: cached, they cost a tenth from the second call on.
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: request.prompt }]
      }
      if (request.temperature !== undefined) body.temperature = request.temperature
      if (request.effort) body.output_config = { effort: request.effort }
      const response = await post(body, request.signal)
      const answer = await response.json() as {
        content?: Array<{ type: string; text?: string }>
        usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
        model?: string
      }
      const text = (answer.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('')
      const fresh = num(answer.usage?.input_tokens)
      const read = num(answer.usage?.cache_read_input_tokens) ?? 0
      const written = num(answer.usage?.cache_creation_input_tokens) ?? 0
      return {
        text,
        inputTokens: fresh === null ? null : fresh + read + written,
        // Some models read the cache for less than a tenth; this is the most it costs.
        ...(fresh !== null && (read || written) ? { billedInputTokens: fresh + read * 0.1 + written * 1.25 } : {}),
        outputTokens: num(answer.usage?.output_tokens),
        model: answer.model ?? request.model
      }
    },

    async *stream(request: StreamRequest): AsyncGenerator<StreamChunk> {
      const body: Record<string, unknown> = {
        model: request.model,
        max_tokens: request.maxTokens ?? 1024,
        system: request.system,
        messages: request.messages.map(m => ({ role: m.role, content: m.content })),
        stream: true
      }
      if (request.temperature !== undefined) body.temperature = request.temperature
      if (request.tools?.length) body.tools = request.tools.map(t => t.anthropic)
      const response = await post(body, request.signal)

      let inputTokens: number | null = null
      let outputTokens: number | null = null
      const tools = new Map<number, { name: string; json: string }>()

      for await (const { data } of readSse(response.body)) {
        const e = parseJson(data) as Record<string, any> | undefined
        if (!e || typeof e !== 'object') continue
        switch (e.type) {
          case 'message_start': {
            const usage = e.message?.usage
            inputTokens = num(usage?.input_tokens) ?? inputTokens
            outputTokens = num(usage?.output_tokens) ?? outputTokens
            break
          }
          case 'content_block_start':
            if (e.content_block?.type === 'tool_use') tools.set(e.index, { name: String(e.content_block.name ?? ''), json: '' })
            break
          case 'content_block_delta':
            if (e.delta?.type === 'text_delta' && e.delta.text) yield { type: 'delta', text: String(e.delta.text) }
            else if (e.delta?.type === 'input_json_delta') {
              const tool = tools.get(e.index)
              if (tool) tool.json += String(e.delta.partial_json ?? '')
            }
            break
          case 'content_block_stop': {
            const tool = tools.get(e.index)
            if (tool) {
              tools.delete(e.index)
              yield { type: 'tool', name: tool.name, input: toolInput(tool.json) }
            }
            break
          }
          case 'message_delta':
            inputTokens = num(e.usage?.input_tokens) ?? inputTokens
            outputTokens = num(e.usage?.output_tokens) ?? outputTokens
            if (e.delta?.stop_reason === 'refusal') throw new ProviderError('anthropic: the model declined to answer')
            break
          case 'error':
            throw new ProviderError(`anthropic: ${e.error?.message ?? 'stream error'}`)
        }
      }
      yield { type: 'usage', inputTokens, outputTokens }
    }
  }
}
