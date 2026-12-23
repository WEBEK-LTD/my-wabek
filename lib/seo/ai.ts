/**
 * AI completions for the SEO tools (server only): the provider configured in
 * /admin/ai-settings, else the platform Anthropic key (lib/platform-keys).
 */
import { platformKey } from '@/lib/platform-keys'
import { getAIConfig, getAIClient } from '@/lib/ai-engine'
import { wellFormedFetch } from '@/lib/well-formed'

/** What the product is, for every SEO prompt (real features only). */
export const PRODUCT_BRIEF = 'a WhatsApp-first CRM: shared team inbox (QR or the official Meta Cloud API), campaigns with approved templates, chatbot builder, contacts and deals, catalog and orders with cash-on-delivery confirmation, helpdesk tickets and knowledge base, appointments and bookings, growth tools (coupons, referrals, review requests), AI assistant and sales agent, automation and journeys, reports, field team tools, integrations and a mobile app'

export async function aiComplete(system: string, prompt: string, maxTokens: number): Promise<string> {
  if (await getAIConfig()) {
    const ai = await getAIClient({ timeoutMs: 24000 })
    const r = await ai.client.chat.completions.create({
      model: ai.model,
      max_tokens: maxTokens,
      temperature: 0.4,
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    })
    return r.choices[0]?.message?.content?.trim() || ''
  }
  const apiKey = await platformKey('ANTHROPIC_API_KEY')
  if (!apiKey) throw Object.assign(new Error('AI is not configured'), { code: 'ai_not_configured' })
  const r = await wellFormedFetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
  })
  if (!r.ok) throw new Error('AI API error: ' + r.status)
  const d = await r.json()
  return d.content?.[0]?.text || ''
}

/** First JSON value in a model answer (tolerates ``` fences and surrounding text). */
export function parseAiJson(raw: string): unknown {
  const s = raw.replace(/```(?:json)?/gi, '').trim()
  try { return JSON.parse(s) } catch { /* fall through */ }
  const start = s.search(/[[{]/)
  if (start < 0) throw new Error('Invalid AI response')
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'))
  return JSON.parse(s.slice(start, end + 1))
}
