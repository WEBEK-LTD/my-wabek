// Model access for the CRM AI features (server only). Uses the AI provider the
// app already has — never a second configuration. The *_API_KEY / AI_STT_* values
// are platform keys (/admin/platform-keys, else env — lib/platform-keys.ts):
//
//   text      1. Admin → AI settings key (DeepSeek / OpenAI, OpenAI-compatible) or DEEPSEEK_API_KEY
//                 (lib/ai-engine getAIConfig)
//             2. ANTHROPIC_API_KEY (already used by the SEO tools, receipts vision and the
//                 template assistant). Model from AI_ANTHROPIC_MODEL or the admin setting
//                 `ai_anthropic_model`, default the current Claude model id below.
//   speech    Whisper-compatible POST {base}/audio/transcriptions: the admin key when the
//             admin provider is OpenAI, else OPENAI_API_KEY, else AI_STT_BASE_URL + AI_STT_API_KEY
//             (any Whisper-compatible service). Model AI_STT_MODEL, default whisper-1.
//
// Cost guards: every call has a hard output cap, a timeout and no retries
// beyond one; inputs are budgeted by the callers (lib/ai-crm/safety.ts).
import { AsyncLocalStorage } from 'node:async_hooks'
import { getAIConfig, getAIClient } from '@/lib/ai-engine'
import { platformKey, platformKeys } from '@/lib/platform-keys'
import { wellFormedFetch } from '@/lib/well-formed'
import { DATA_RULES } from './safety'

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const OUTPUT_CAP = 3200 // an agent's reply of 3,000 characters can still be translated

export class AiUnavailable extends Error { constructor(code = 'ai_not_configured') { super(code) } }

const deadlineOf = new AsyncLocalStorage<number>()
/** Every model call made in `run` ends before `deadline` (epoch ms), by itself, so its quota is given back. */
export const withAiDeadline = <T>(deadline: number, run: () => Promise<T>): Promise<T> => deadlineOf.run(deadline, run)
/** The deadline of the running job, if any. */
export const aiDeadline = () => deadlineOf.getStore()
const inTime = (ms: number) => Math.min(ms, Math.max(1000, (deadlineOf.getStore() ?? Infinity) - Date.now()))

export interface CompleteInput {
  system: string
  user: string
  maxTokens?: number
  temperature?: number
  json?: boolean
  timeoutMs?: number
}
export interface CompleteOutput { text: string; inputTokens: number; outputTokens: number; model: string; provider: string }

async function anthropicModel(): Promise<string> {
  const env = String(process.env.AI_ANTHROPIC_MODEL || '').trim()
  if (env) return env
  try {
    const { getSetting } = await import('@/lib/settings')
    const s = await getSetting('ai_anthropic_model', '')
    if (typeof s === 'string' && s.trim()) return s.trim()
  } catch { /* settings table missing */ }
  return DEFAULT_CLAUDE_MODEL
}

export async function aiConfigured(): Promise<boolean> {
  if (await platformKey('ANTHROPIC_API_KEY')) return true
  return !!(await getAIConfig().catch(() => null))
}

/** One completion. The system prompt always carries the data-handling rules. */
export async function aiComplete(p: CompleteInput): Promise<CompleteOutput> {
  const maxTokens = Math.max(16, Math.min(p.maxTokens ?? 500, OUTPUT_CAP))
  const timeoutMs = inTime(Math.max(2000, Math.min(p.timeoutMs ?? 25000, 60000)))
  const system = `${p.system}\n\n${DATA_RULES}${p.json ? '\n\nAnswer with ONE JSON object only, no prose, no code fences.' : ''}`

  const cfg = await getAIConfig().catch(() => null)
  if (cfg) {
    const { client, model, provider } = await getAIClient({ timeoutMs, maxRetries: deadlineOf.getStore() ? 0 : 1 })
    const r = await client.chat.completions.create({
      model, max_tokens: maxTokens, temperature: p.temperature ?? 0.2,
      ...(p.json ? { response_format: { type: 'json_object' as const } } : {}),
      messages: [{ role: 'system', content: system }, { role: 'user', content: p.user }],
    })
    return {
      text: r.choices?.[0]?.message?.content || '',
      inputTokens: r.usage?.prompt_tokens || 0, outputTokens: r.usage?.completion_tokens || 0, model, provider,
    }
  }

  const key = await platformKey('ANTHROPIC_API_KEY')
  if (!key) throw new AiUnavailable()
  const model = await anthropicModel()
  // Current Claude models always think; `effort: low` keeps it short and the
  // output budget leaves room for that on top of the answer. Sampling
  // parameters are not sent (current models reject them).
  const res = await wellFormedFetch(ANTHROPIC_URL, {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
      // verify: server-side refusal fallback beta (re-runs a declined request on a fallback model)
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model, max_tokens: maxTokens + 2048, system,
      output_config: { effort: 'low' },
      fallbacks: 'default',
      messages: [{ role: 'user', content: p.user }],
    }),
  })
  if (!res.ok) throw new Error(`ai_http_${res.status}`)
  const j = await res.json() as { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number }; model?: string }
  if (j.stop_reason === 'refusal') throw new Error('ai_refused')
  return {
    text: (j.content || []).filter(b => b.type === 'text').map(b => b.text || '').join(''),
    inputTokens: j.usage?.input_tokens || 0, outputTokens: j.usage?.output_tokens || 0, model: j.model || model, provider: 'anthropic',
  }
}

// ── Speech to text ────────────────────────────────────────────────────────────

/** Whisper's upload limit is 25 MB; voice notes are far smaller. Cost guard. */
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024

interface SttProvider { baseURL: string; apiKey: string; model: string }

export async function sttProvider(): Promise<SttProvider | null> {
  const model = String(process.env.AI_STT_MODEL || '').trim() || 'whisper-1'
  const cfg = await getAIConfig().catch(() => null)
  if (cfg?.provider === 'openai') return { baseURL: cfg.baseURL, apiKey: cfg.apiKey, model }
  const k = await platformKeys(['OPENAI_API_KEY', 'AI_STT_BASE_URL', 'AI_STT_API_KEY'] as const)
  if (k.OPENAI_API_KEY) return { baseURL: 'https://api.openai.com/v1', apiKey: k.OPENAI_API_KEY, model }
  const base = k.AI_STT_BASE_URL.replace(/\/+$/, '')
  if (base && k.AI_STT_API_KEY && /^https:\/\//.test(base)) return { baseURL: base, apiKey: k.AI_STT_API_KEY, model }
  return null
}

export interface Transcript { text: string; language: string | null; seconds: number | null; model: string }

export async function transcribeAudio(audio: { buffer: Buffer; mime: string; filename?: string }): Promise<Transcript> {
  const p = await sttProvider()
  if (!p) throw new AiUnavailable('stt_not_configured')
  if (audio.buffer.length > MAX_AUDIO_BYTES) throw new Error('audio_too_large')
  const ext = audio.mime.includes('ogg') ? 'ogg' : audio.mime.includes('mpeg') ? 'mp3' : audio.mime.includes('mp4') || audio.mime.includes('m4a') ? 'm4a' : audio.mime.includes('webm') ? 'webm' : audio.mime.includes('wav') ? 'wav' : 'ogg'
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(audio.buffer)], { type: audio.mime || 'audio/ogg' }), audio.filename || `voice.${ext}`)
  form.append('model', p.model)
  form.append('response_format', 'verbose_json') // verify: provider supports verbose_json (language + duration)
  const res = await fetch(`${p.baseURL}/audio/transcriptions`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(inTime(45000)),
    headers: { Authorization: `Bearer ${p.apiKey}` },
  })
  if (!res.ok) throw new Error(`stt_http_${res.status}`)
  const j = await res.json() as { text?: string; language?: string; duration?: number }
  return { text: String(j.text || '').trim(), language: j.language || null, seconds: Number.isFinite(j.duration) ? Number(j.duration) : null, model: p.model }
}
