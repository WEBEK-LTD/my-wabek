// Receipt reading with a vision model. Uses the AI provider the app already
// has: the admin AI settings when they point to OpenAI (DeepSeek has no
// vision model), else OPENAI_API_KEY, else ANTHROPIC_API_KEY (already used by
// the SEO tools). RECEIPT_VISION_MODEL overrides the model.
import axios from 'axios'
import { platformKeys } from '@/lib/platform-keys'
import { getAIConfig } from '@/lib/ai-engine'
import { parseReceiptJson, type ReceiptExtraction } from './logic'

export const RECEIPT_PROMPT = `You read payment receipts and transfer screenshots sent by customers on WhatsApp:
InstaPay, Vodafone Cash, Orange Cash, Etisalat Cash, Fawry, bank transfers (Egypt, Gulf, Turkey: Ziraat, Garanti BBVA, İş Bankası, Akbank, Yapı Kredi, Al Rajhi, Emirates NBD, QNB, CIB …), PayPal, card slips.
Text can be Arabic, English, French or Turkish; digits can be Arabic-Indic.
Return ONLY one JSON object, no prose:
{"is_receipt": boolean, "amount": number|null, "currency": "ISO 4217 code"|null, "paid_at": "ISO 8601 date-time"|null,
 "sender_name": string|null, "sender_account": string|null, "recipient_name": string|null, "reference": string|null,
 "provider": string|null, "confidence": number between 0 and 1}
Rules: amount is the transferred amount (not the balance, not fees). Use null for anything you cannot read.
confidence is how sure you are that amount and date are read correctly. is_receipt=false for any image that is not a payment proof.`

export interface VisionResult { extraction: ReceiptExtraction | null; model: string; error?: string }

type Provider = { kind: 'openai'; apiKey: string; baseURL: string; model: string } | { kind: 'anthropic'; apiKey: string; model: string }

export async function visionProvider(): Promise<Provider | null> {
  const override = (process.env.RECEIPT_VISION_MODEL || '').trim()
  try {
    const cfg = await getAIConfig()
    if (cfg && cfg.provider === 'openai') return { kind: 'openai', apiKey: cfg.apiKey, baseURL: cfg.baseURL, model: override || (/gpt-4o|gpt-4\.1|gpt-5|o4/.test(cfg.model) ? cfg.model : 'gpt-4o-mini') }
  } catch { /* fall through */ }
  const k = await platformKeys(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY'] as const)
  if (k.OPENAI_API_KEY) return { kind: 'openai', apiKey: k.OPENAI_API_KEY, baseURL: 'https://api.openai.com/v1', model: override || 'gpt-4o-mini' }
  if (k.ANTHROPIC_API_KEY) return { kind: 'anthropic', apiKey: k.ANTHROPIC_API_KEY, model: override || 'claude-sonnet-5-5' }
  return null
}

/** What the model says about one image, as text (JSON was asked for). */
export async function askVision(p: Provider, q: { model: string; system: string; ask: string; image: { base64: string; mime: string }; detail: 'high' | 'low'; maxTokens: number }): Promise<string> {
  if (p.kind === 'openai') {
    const { data } = await axios.post(`${p.baseURL}/chat/completions`, {
      model: q.model, temperature: 0, max_tokens: q.maxTokens, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: q.system },
        { role: 'user', content: [
          { type: 'text', text: q.ask },
          { type: 'image_url', image_url: { url: `data:${q.image.mime};base64,${q.image.base64}`, detail: q.detail } },
        ] },
      ],
    }, { headers: { Authorization: `Bearer ${p.apiKey}` }, timeout: 45000 })
    return String(data?.choices?.[0]?.message?.content || '')
  }
  const { data } = await axios.post('https://api.anthropic.com/v1/messages', {
    model: q.model, system: q.system,
    // Current Claude models think first, and that counts as output: same settings as lib/ai-crm/provider.ts.
    max_tokens: q.maxTokens + 2048, output_config: { effort: 'low' }, fallbacks: 'default',
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: q.image.mime, data: q.image.base64 } },
      { type: 'text', text: `${q.ask} Answer with the JSON object only.` },
    ] }],
  }, { headers: { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01' }, timeout: 45000 })
  return (data?.content || []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('')
}

export async function readReceiptImage(image: { base64: string; mime: string }): Promise<VisionResult> {
  const p = await visionProvider()
  if (!p) return { extraction: null, model: '', error: 'ai_not_configured' }
  try {
    const extraction = parseReceiptJson(await askVision(p, { model: p.model, system: RECEIPT_PROMPT, ask: 'Read this receipt.', image, detail: 'high', maxTokens: 400 }))
    return { extraction, model: p.model, error: extraction ? undefined : 'unparseable' }
  } catch (e: unknown) {
    const err = e as { response?: { status?: number }; message?: string }
    return { extraction: null, model: p.model, error: err.response?.status ? `ai_http_${err.response.status}` : 'ai_error' }
  }
}
