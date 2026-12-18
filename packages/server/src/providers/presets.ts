import type { OpenAIOptions } from './openai.js'

/** A provider known by name: its OpenAI-compatible address and the environment variables of its key. */
interface Preset extends Pick<OpenAIOptions, 'maxTokensField' | 'effort' | 'keyHeader'> {
  label: string
  /** None: the address is the customer's own (Azure, Bedrock) and has to be given. */
  baseUrl?: string
  env: string[]
}

/** Providers that need only a key. Their models are listed as `<name>/<model>`. */
export const PRESETS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', env: ['OPENAI_API_KEY'], maxTokensField: 'max_completion_tokens', effort: true },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], effort: true },
  azure: { label: 'Azure OpenAI', env: ['AZURE_OPENAI_API_KEY'], maxTokensField: 'max_completion_tokens', effort: true, keyHeader: 'api-key' },
  bedrock: { label: 'Amazon Bedrock', env: ['AWS_BEARER_TOKEN_BEDROCK'] },
  mistral: { label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', env: ['MISTRAL_API_KEY'] },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', env: ['GROQ_API_KEY'] },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', env: ['DEEPSEEK_API_KEY'] },
  xai: { label: 'xAI', baseUrl: 'https://api.x.ai/v1', env: ['XAI_API_KEY'] },
  cohere: { label: 'Cohere', baseUrl: 'https://api.cohere.ai/compatibility/v1', env: ['COHERE_API_KEY', 'CO_API_KEY'] },
  moonshot: { label: 'Moonshot (Kimi)', baseUrl: 'https://api.moonshot.ai/v1', env: ['MOONSHOT_API_KEY'] },
  qwen: { label: 'Alibaba Qwen', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', env: ['DASHSCOPE_API_KEY'] },
  zai: { label: 'Z.ai (GLM)', baseUrl: 'https://api.z.ai/api/paas/v4', env: ['ZAI_API_KEY'] },
  cerebras: { label: 'Cerebras', baseUrl: 'https://api.cerebras.ai/v1', env: ['CEREBRAS_API_KEY'] },
  together: { label: 'Together AI', baseUrl: 'https://api.together.xyz/v1', env: ['TOGETHER_API_KEY'] },
  fireworks: { label: 'Fireworks AI', baseUrl: 'https://api.fireworks.ai/inference/v1', env: ['FIREWORKS_API_KEY'] },
  nvidia: { label: 'NVIDIA NIM', baseUrl: 'https://integrate.api.nvidia.com/v1', env: ['NVIDIA_API_KEY'] },
  huggingface: { label: 'Hugging Face', baseUrl: 'https://router.huggingface.co/v1', env: ['HF_TOKEN'] },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', env: ['OPENROUTER_API_KEY'] },
  vercel: { label: 'Vercel AI Gateway', baseUrl: 'https://ai-gateway.vercel.sh/v1', env: ['AI_GATEWAY_API_KEY'] }
} as const satisfies Record<string, Preset>

export type PresetName = keyof typeof PRESETS

export const presetNames = Object.keys(PRESETS) as PresetName[]

export const preset = (name: PresetName): Preset => PRESETS[name]
