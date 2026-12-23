import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { checkPlanFeature } from '@/lib/middleware'
import { consumeAiQuota } from '@/lib/ai-engine'
import { aiComplete, aiConfigured } from '@/lib/ai-crm/provider'

const TONES = ['friendly', 'professional', 'urgent', 'casual', 'formal', 'playful', 'persuasive']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'campaigns')
  if (!user) return

  const { prompt } = req.body || {}
  if (!prompt || typeof prompt !== 'string') return res.status(400).json({ error: 'prompt required' })
  if (prompt.length > 2000) return res.status(400).json({ error: 'prompt too long' })
  const tone = TONES.includes(String(req.body?.tone)) ? String(req.body.tone) : 'friendly'
  const type = String(req.body?.type || 'promotional').replace(/[^\w -]/g, '').slice(0, 40) || 'promotional'

  if (!(await checkPlanFeature(user.userId, 'allow_ai'))) {
    return res.status(403).json({
      error: 'Upgrade required',
      detail: 'AI generation is available on Pro and Business plans.',
      upgrade_required: true,
    })
  }

  if (!(await aiConfigured())) return res.status(500).json({ error: 'AI is not configured' })

  if (!(await consumeAiQuota(user.userId))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.', code: 'ai_daily_limit' })
  }

  try {
    const systemPrompt = `You are a WhatsApp marketing expert. Generate a WhatsApp campaign message.

IMPORTANT RULES:
- WhatsApp supports: *bold*, _italic_, ~strikethrough~, emojis
- NO HTML, NO markdown headers (#), NO bullet points with -
- Use ✅ 📌 🔥 etc for visual structure
- Keep it concise and mobile-friendly
- {{name}} is replaced by each customer's name. Write no other placeholder: nothing would fill it in
- Use only facts from the description. Leave out a price, discount, date, link or business name it does not give

Respond with the list of blocks. Each block has: { "type": "header"|"text"|"button"|"divider", "content": "..." }

Example:
{"blocks": [
  {"type": "header", "content": "🔥 Special Deal for {{name}}!"},
  {"type": "text", "content": "Hi {{name}}, we have something amazing for you today."},
  {"type": "text", "content": "✅ *50% OFF* all products\\n✅ Limited time!"},
  {"type": "button", "content": "🛒 Reply *YES* and we will send you the details"},
  {"type": "divider", "content": ""},
  {"type": "text", "content": "_Reply STOP to unsubscribe_"}
]}`

    const userPrompt = `Create a ${type} WhatsApp campaign message with ${tone} tone.
Campaign description: ${prompt}
Generate 4-7 blocks maximum. Make it compelling and action-oriented.`

    const { text } = await aiComplete({ system: systemPrompt, user: userPrompt, json: true, maxTokens: 1200, temperature: 0.7, timeoutMs: 24000 })
    const parsedBlocks = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || '{}').blocks
    if (!Array.isArray(parsedBlocks) || !parsedBlocks.length) throw new Error(`Invalid AI response format (${text.length} characters)`)
    const blocks = parsedBlocks.slice(0, 20).map((b: { type: string; content: string }, i: number) => ({
      type: String(b?.type || 'text'),
      content: String(b?.content ?? ''),
      id: `ai-${Date.now()}-${i}`,
    }))

    return res.status(200).json({ blocks, raw: text })
  } catch (err: unknown) {
    console.error('[ai-generate] error:', err instanceof Error ? err.message : err)
    return res.status(500).json({ error: 'AI generation failed' })
  }
}
