// The platform's AI provider (OpenAI-compatible): key, address, model and the
// request defaults it needs, for every feature that writes text with AI.
// Server only: the key never leaves the server.
import { wellFormedFetch } from './well-formed'

interface Provider { baseURL: string; defaultModel: string; defaults?: Record<string, unknown> }

const AI_PROVIDERS: Record<string, Provider> = {
  // DeepSeek's current models think before they answer unless told not to. That hidden
  // text counts toward max_tokens, so our short answers came back empty.
  deepseek: { baseURL: 'https://api.deepseek.com', defaultModel: 'deepseek-v4-flash', defaults: { thinking: { type: 'disabled' } } },
  openai: { baseURL: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
}

/** Where the key of each provider is stored. */
export const AI_KEY_SETTING: Record<string, string> = { deepseek: 'ai_deepseek_api_key', openai: 'ai_openai_api_key' }

/**
 * The key saved for one provider. Older installations have one field for both: with
 * OpenAI chosen and no key of its own, the key in the old field is the OpenAI one.
 */
export function savedKeyFor(provider: string, saved: { current: string; deepseek: string; openai: string }): string {
  const oldFieldIsOpenAI = saved.current === 'openai' && !saved.openai
  if (provider === 'openai') return saved.openai || (oldFieldIsOpenAI ? saved.deepseek : '')
  return oldFieldIsOpenAI ? '' : saved.deepseek
}

export interface AIClientConfig {
  provider: string
  apiKey: string
  baseURL: string
  model: string
  /** Fields the provider needs in the body of every chat request. */
  defaults: Record<string, unknown>
  source: 'admin' | 'env'
}

/**
 * Provider / key / model for the AI features (auto-replies, AI test, reply
 * suggestions, support AI, quality reviews). The key saved in /admin/ai-settings
 * wins, with the admin's provider and optional `ai_model` setting; otherwise
 * DEEPSEEK_API_KEY (platform key: /admin/platform-keys, else the environment).
 */
export async function getAIConfig(): Promise<AIClientConfig | null> {
  const { getSetting } = await import('./settings')
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const config = (provider: string, apiKey: string, model: string, source: AIClientConfig['source']): AIClientConfig => {
    const name = AI_PROVIDERS[provider] ? provider : 'deepseek'
    const p = AI_PROVIDERS[name]
    return { provider: name, apiKey, baseURL: p.baseURL, model: model || p.defaultModel, defaults: p.defaults || {}, source }
  }
  const provider = str(await getSetting('ai_provider', 'deepseek')) || 'deepseek'
  const adminKey = savedKeyFor(provider, {
    current: provider, deepseek: str(await getSetting(AI_KEY_SETTING.deepseek, '')), openai: str(await getSetting(AI_KEY_SETTING.openai, '')),
  })
  if (adminKey) return config(provider, adminKey, str(await getSetting('ai_model', '')), 'admin')
  const { platformKey } = await import('./platform-keys')
  const envKey = str(await platformKey('DEEPSEEK_API_KEY'))
  return envKey ? config('deepseek', envKey, str(process.env.DEEPSEEK_MODEL), 'env') : null
}

/**
 * OpenAI-compatible client for getAIConfig(); throws when AI is not configured.
 * `timeoutMs` covers the whole answer, retries included. Chat requests get the
 * provider's defaults; a caller can still set its own value.
 */
export async function getAIClient(opts: { maxRetries?: number; timeoutMs?: number } = {}) {
  const cfg = await getAIConfig()
  if (!cfg) throw new Error('AI is not configured (no key in admin AI settings or DEEPSEEK_API_KEY)')
  const { default: OpenAI } = await import('openai')
  const timeout = Math.max(1000, Math.min(opts.timeoutMs ?? 20000, 60000))
  const client = new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL, timeout, maxRetries: opts.maxRetries ?? 1, fetch: wellFormedFetch })
  const completions = client.chat.completions
  const create = completions.create.bind(completions) as (body: object, options: object) => Promise<unknown>
  completions.create = (async (body: object, options: { timeout?: number } = {}) => {
    // The SDK stops its own timer at the response headers. DeepSeek sends those at once
    // and the answer when it is ready, so that timer never ends a slow answer.
    // Racing it also cuts the SDK's wait before a retry (Retry-After).
    const signal = AbortSignal.timeout(options.timeout ?? timeout)
    const outOfTime = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new OpenAI.APIConnectionTimeoutError())))
    try {
      return await Promise.race([create({ ...cfg.defaults, ...body }, { signal, ...options }), outOfTime])
    } catch (e) {
      throw signal.aborted ? new OpenAI.APIConnectionTimeoutError() : e
    }
  }) as unknown as typeof completions.create
  return { client, model: cfg.model, provider: cfg.provider }
}

/** The model did not answer in time. */
export function isTimeoutError(e: unknown): boolean {
  const err = e as { name?: string; message?: string; constructor?: { name?: string } } | null
  const name = String(err?.name || err?.constructor?.name || '')
  return /timeout/i.test(name) || /timed? ?out/i.test(String(err?.message || ''))
}
