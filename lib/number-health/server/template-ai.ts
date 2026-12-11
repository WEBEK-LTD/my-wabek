// AI drafting for the template writing assistant (server only). Uses the
// platform's AI provider (admin AI settings / DEEPSEEK_API_KEY, OpenAI-
// compatible); falls back to ANTHROPIC_API_KEY when that is the only key.
import { getAIConfig, getAIClient } from '@/lib/ai-engine'
import { platformKey } from '@/lib/platform-keys'
import type { TemplateCategory, TemplateDraft, TemplateButton } from '../template-lint'

const LANG_NAMES: Record<string, string> = { en: 'English', en_US: 'English (US)', en_GB: 'English (UK)', ar: 'Arabic', fr: 'French', tr: 'Turkish', es: 'Spanish', de: 'German', pt_BR: 'Portuguese (Brazil)', id: 'Indonesian', ur: 'Urdu', hi: 'Hindi' }

const RULES = `Meta WhatsApp template rules you MUST follow:
- Categories: MARKETING (promotions, offers, newsletters, re-engagement), UTILITY (a specific transaction or request the user already made: order, booking, account, payment updates; no promotional language at all), AUTHENTICATION (one-time codes only; Meta supplies the fixed text).
- Variables are {{1}}, {{2}} … in order (no gaps), never at the very start or the very end of the body, never two variables next to each other, and the body needs enough plain words around them.
- Every variable needs a realistic sample value.
- Body ≤ 1024 characters; header (optional, text) ≤ 60 characters, no emojis, at most one variable; footer ≤ 60 characters, no variables.
- Buttons (optional, ≤ 3 here): QUICK_REPLY (text ≤ 25) or URL (text ≤ 25, https URL, full domain, no link shorteners).
- No threatening, misleading or abusive content; no requests for full card numbers or passwords.
- Template name: lowercase letters, digits and underscores.`

export interface AiTemplateResult { draft: Omit<TemplateDraft, 'language' | 'category'>; explanation: string; category_hint?: TemplateCategory }

function parse(text: string): AiTemplateResult | null {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const j = JSON.parse(m[0])
    const buttons: TemplateButton[] = Array.isArray(j.buttons) ? j.buttons.slice(0, 3).map((b: any) => ({
      type: b?.type === 'URL' ? 'URL' : 'QUICK_REPLY', text: String(b?.text || '').slice(0, 25), ...(b?.type === 'URL' ? { url: String(b?.url || '') } : {}),
    })) : []
    const samples: Record<string, string> = {}
    if (j.samples && typeof j.samples === 'object') for (const [k, v] of Object.entries(j.samples)) samples[String(k)] = String(v)
    return {
      draft: {
        name: String(j.name || 'new_template').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'new_template',
        header: j.header ? String(j.header) : null,
        body: String(j.body || ''),
        footer: j.footer ? String(j.footer) : null,
        buttons, samples,
      },
      explanation: String(j.explanation || ''),
      category_hint: ['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(j.category_hint) ? j.category_hint : undefined,
    }
  } catch { return null }
}

export async function aiTemplate(p: {
  mode: 'write' | 'improve'; category: TemplateCategory; language: string; brief?: string; draft?: Partial<TemplateDraft>; uiLang: string
}): Promise<AiTemplateResult> {
  const lang = LANG_NAMES[p.language] || p.language
  const explainLang = LANG_NAMES[p.uiLang] || 'English'
  const system = `You write WhatsApp Business message templates that Meta approves on the first try.
${RULES}
Answer with ONE JSON object only: {"name": "...", "header": "..."|null, "body": "...", "footer": "..."|null, "buttons": [{"type":"QUICK_REPLY"|"URL","text":"...","url":"..."}], "samples": {"1": "...", "2": "..."}, "category_hint": "MARKETING"|"UTILITY"|"AUTHENTICATION", "explanation": "..."}
Write the template itself in ${lang}. Write "explanation" in ${explainLang}: 2-4 short sentences on why it fits the category and Meta's rules (mention any change you made).`
  const user = p.mode === 'improve'
    ? `Improve this ${p.category} template so Meta approves it, keeping its meaning:\n${JSON.stringify({ header: p.draft?.header || null, body: p.draft?.body || '', footer: p.draft?.footer || null, buttons: p.draft?.buttons || [], samples: p.draft?.samples || {} })}`
    : `Write a ${p.category} template for: ${String(p.brief || '').slice(0, 1500)}`

  let text = ''
  let anthropicKey = ''
  const cfg = await getAIConfig()
  if (cfg) {
    const { client, model } = await getAIClient({ timeoutMs: 25000 })
    const r = await client.chat.completions.create({
      model, temperature: 0.4, max_tokens: 900,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    })
    text = r.choices?.[0]?.message?.content || ''
  } else if ((anthropicKey = await platformKey('ANTHROPIC_API_KEY'))) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', 'x-api-key': anthropicKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.TEMPLATE_ASSISTANT_MODEL || 'claude-sonnet-4-20250514', max_tokens: 900, system, messages: [{ role: 'user', content: user }] }),
    })
    if (!r.ok) throw new Error(`AI provider returned ${r.status}`)
    const j = await r.json() as { content?: Array<{ type: string; text?: string }> }
    text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('')
  } else {
    throw new Error('ai_not_configured')
  }
  const out = parse(text)
  if (!out || !out.draft.body) throw new Error('ai_bad_output')
  return out
}
