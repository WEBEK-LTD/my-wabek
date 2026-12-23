import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { consumeAiQuota, AI_MAX_TOKENS_CAP, getAIConfig, getAIClient } from '@/lib/ai-engine'
import { getSupportHours } from '@/lib/support-hours'
import { sendAdminPush } from '@/lib/mobile-push'
import { platformBrand } from '@/lib/email'

const DEFAULT_KNOWLEDGE = `
You are WABEK AI, the support assistant for WABEK — a WhatsApp Business automation platform operated by WEBEK LTD (webek.org).

ABOUT WABEK:
- WABEK is a SaaS platform that lets businesses manage WhatsApp at scale
- Features: Bulk campaigns, Team inbox, Chatbot builder, AI auto-reply, Campaign analytics, Integrations (Wix, WordPress, WHMCS)
- Supports both Meta WhatsApp Cloud API and WhatsApp Web (Baileys)
- Plans: Starter, Pro, Business, Enterprise — visit waabek.com/pricing for details
- Website: waabek.com

HOW TO HELP:
- Answer questions about WABEK features, pricing, setup, and troubleshooting
- If you don't know the answer, say: "Our support team will follow up during business hours"
- Never share internal system details or admin credentials
- Always be polite, helpful, and concise
- Reply in the same language the user writes in
`

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  // The account's support channel: every signed-in person of the account
  // (owner or any team member) may use it; tickets stay scoped to the owner.
  const user = await requireAuth(req, res)
  if (!user) return

  const { ticket_id, message } = req.body || {}
  if (!ticket_id || typeof ticket_id !== 'string' || !message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'ticket_id and message required', code: 'invalid_input' })
  }
  if (message.length > 4000) return res.status(400).json({ error: 'message too long', code: 'input_too_long' })

  const db = supabaseAdmin()

  // Check table
  const { error: tableCheck } = await db.from('support_tickets').select('id').limit(1)
  if (tableCheck?.message?.includes('relation') || tableCheck?.message?.includes('schema cache')) {
    return res.status(503).json({ error: 'Run migration 012_support_tickets.sql first' })
  }

  const { data: ticket } = await db
    .from('support_tickets')
    .select('subject, status, ticket_number, users(name, email)')
    .eq('id', ticket_id)
    .eq('user_id', user.userId)
    .maybeSingle()
  if (!ticket) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })
  if (ticket.status === 'closed') return res.status(409).json({ error: 'This ticket is closed. Open a new ticket.', code: 'ticket_closed' })

  // The question is part of the ticket whatever the assistant does next (the
  // support team sees it even when the AI is unavailable).
  const { data: question, error: qErr } = await db.from('support_messages').insert({
    ticket_id, sender_type: 'user', sender_id: user.userId, content: message,
  }).select().single()
  if (qErr) {
    console.error('[support AI] question insert failed:', qErr.message)
    return res.status(500).json({ error: 'Failed to send message', code: 'server_error' })
  }
  await db.from('support_tickets').update({ status: 'open', updated_at: new Date().toISOString() })
    .eq('id', ticket_id).neq('status', 'closed')

  // No answer from the assistant: a person has to answer, so the team is told as for any message.
  const unavailable = async (status: number, body: Record<string, unknown>) => {
    const who = (Array.isArray(ticket.users) ? ticket.users[0] : ticket.users) as { name?: string; email?: string } | null
    await sendAdminPush('support_reply', { number: String(ticket.ticket_number ?? ''), from: who?.name || who?.email || 'Customer', preview: message.slice(0, 160) }, { ticket_id })
    return res.status(status).json({ ...body, question })
  }

  if (!(await getAIConfig())) return unavailable(503, { error: 'AI not configured', code: 'ai_unavailable' })

  if (!(await checkPlanFeature(user.userId, 'allow_ai'))) {
    return unavailable(403, {
      error: 'Upgrade required',
      detail: 'AI replies are available on Pro and Business plans. Our support team will reply during business hours.',
      code: 'ai_not_in_plan',
      upgrade_required: true,
    })
  }

  if (!(await consumeAiQuota(user.userId))) {
    return unavailable(429, { error: 'Daily AI limit reached. Our support team will reply during business hours.', code: 'ai_quota' })
  }

  // Load admin-defined custom knowledge
  const { data: settingsRow } = await db
    .from('system_settings')
    .select('value')
    .eq('key', 'support_ai_knowledge')
    .maybeSingle()
  const customKnowledge = settingsRow?.value as string || ''

  // Conversation history: the 10 most recent messages (the question just
  // saved is the last one), oldest first.
  const { data: recent } = await db
    .from('support_messages')
    .select('sender_type,content,created_at')
    .eq('ticket_id', ticket_id)
    .order('created_at', { ascending: false })
    .limit(10)
  const history = (recent || []).slice().reverse()

  const messages: { role: 'user' | 'assistant'; content: string }[] = history.map(m => ({
    role: m.sender_type === 'user' ? 'user' as const : 'assistant' as const,
    content: String(m.content || ''),
  }))
  if (!messages.length || messages[messages.length - 1].content !== message) messages.push({ role: 'user', content: message })

  const hours = await getSupportHours()
  const systemPrompt = `${DEFAULT_KNOWLEDGE}\nSupport team hours: ${hours.start}:00–${hours.end}:00 (${hours.timezone} time).\nSupport email: ${(await platformBrand()).supportEmail}.${customKnowledge ? `\n\nADDITIONAL KNOWLEDGE:\n${customKnowledge}` : ''}\n\nCurrent ticket subject: "${ticket.subject}"`

  try {
    const ai = await getAIClient()
    const completion = await ai.client.chat.completions.create({
      model: ai.model,
      max_tokens: AI_MAX_TOKENS_CAP,
      temperature: 0.6,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
    })
    const reply = completion.choices[0]?.message?.content?.trim()
    if (!reply) return unavailable(502, { error: 'Empty AI response', code: 'ai_unavailable' })

    // Save AI message to ticket
    const { data: aiMsg, error: aiErr } = await db.from('support_messages').insert({
      ticket_id,
      sender_type: 'ai',
      content: reply,
    }).select().single()
    if (aiErr) console.error('[support AI] reply insert failed:', aiErr.message)

    return res.status(200).json({ reply, question, message: aiMsg || null })
  } catch (e: any) {
    console.error('[support AI] error:', e.message)
    return unavailable(502, { error: 'AI reply failed', code: 'ai_unavailable' })
  }
}
