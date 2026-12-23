import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { checkPlanFeature } from '@/lib/middleware'
import { finishKbAnswer, kbForMessage } from '@/lib/crm-support/kb'
import { clampMaxTokens, clampTemperature, consumeAiQuota, getAIConfig, getAIClient } from '@/lib/ai-engine'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'ai')
  if (!user) return

  const { message, system_prompt, company_name, max_tokens, temperature } = req.body || {}
  if (!message || typeof message !== 'string') return res.status(400).json({ error: 'message required' })
  if (message.length > 4000) return res.status(400).json({ error: 'message too long' })
  if (system_prompt !== undefined && system_prompt !== null && (typeof system_prompt !== 'string' || system_prompt.length > 8000)) {
    return res.status(400).json({ error: 'system_prompt too long' })
  }

  if (!(await checkPlanFeature(user.userId, 'allow_ai'))) {
    return res.status(403).json({
      error: 'Upgrade required',
      code: 'plan_feature',
      feature: 'allow_ai',
      detail: 'AI Agents are available on Pro and Business plans.',
      upgrade_required: true,
    })
  }

  if (!(await getAIConfig())) {
    return res.status(500).json({ error: 'AI is not configured' })
  }

  if (!(await consumeAiQuota(user.userId))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.', code: 'ai_daily_limit' })
  }

  try {
    const ai = await getAIClient()

    const systemPrompt = system_prompt ||
      `You are a helpful customer support assistant for ${String(company_name || 'our company').slice(0, 200)}. Be friendly, concise. Reply in the same language the customer uses.`

    // The same sources as a real reply (lib/ai-engine.ts).
    const kb = await kbForMessage(user.userId, message).catch(() => null)
    const completion = await ai.client.chat.completions.create({
      model: ai.model,
      max_tokens: clampMaxTokens(max_tokens),
      temperature: clampTemperature(temperature),
      messages: [{ role: 'system', content: kb?.context ? `${systemPrompt}\n\n${kb.context}` : systemPrompt }, { role: 'user', content: message }],
    })

    const reply = completion.choices[0]?.message?.content?.trim()
    if (!reply) {
      console.error('AI test: empty answer:', completion.choices[0]?.finish_reason)
      return res.status(502).json({ error: 'AI request failed' })
    }
    return res.status(200).json({ reply: finishKbAnswer(reply, kb, { count: false }), model: ai.model })
  } catch (e: any) {
    console.error('AI test error:', e?.message)
    return res.status(500).json({ error: 'AI request failed' })
  }
}
