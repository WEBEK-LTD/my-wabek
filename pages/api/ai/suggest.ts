import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { clampMaxTokens, clampTemperature, consumeAiQuota, getAIConfig, getAIClient } from '@/lib/ai-engine'
import { getAllowedInstances } from '@/lib/inbox-access'
import { finishKbAnswer, kbForMessage } from '@/lib/crm-support/kb'
import { normalizeBotSettings } from '@/lib/channels/bot-routing'
import { isExtraChannel } from '@/lib/channels/types'
import { messageFilter, recordAccess, recordVisible } from '@/lib/governance/scope'

/**
 * POST /api/ai/suggest { conversation_id } | { contact_id, instance_id? }
 *
 * One suggested agent reply for an inbox conversation, written with the
 * account's AI settings (system prompt / company name of the conversation's
 * number, else the account default) from the last 15 messages. Nothing is
 * sent: the agent reviews and edits the suggestion in the composer.
 * Gated by the plan's allow_ai flag and the per-user daily AI quota.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HISTORY = 15
const SUGGEST_MAX_TOKENS = 300
const MEDIA_PLACEHOLDER = /^\[(image|video|audio|document|sticker|ptt)\]$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return

  const { conversation_id, contact_id, instance_id } = req.body || {}
  if (conversation_id !== undefined && (typeof conversation_id !== 'string' || !UUID.test(conversation_id))) {
    return res.status(400).json({ error: 'Invalid conversation_id' })
  }
  if (contact_id !== undefined && (typeof contact_id !== 'string' || !UUID.test(contact_id))) {
    return res.status(400).json({ error: 'Invalid contact_id' })
  }
  if (instance_id !== undefined && instance_id !== null && (typeof instance_id !== 'string' || !UUID.test(instance_id))) {
    return res.status(400).json({ error: 'Invalid instance_id' })
  }
  if (!conversation_id && !contact_id) return res.status(400).json({ error: 'conversation_id or contact_id required' })

  const db = supabaseAdmin()
  const ownerId = user.userId

  // Resolve the conversation (contact + number), scoped to this account.
  let contactId: string | null = contact_id || null
  let instanceId: string | null = instance_id || null
  let channel = 'whatsapp', channelAccountId: string | null = null
  const access = await recordAccess(user)
  if (conversation_id) {
    const { data: conv } = await db.from('conversation_assignments')
      .select('id, contact_id, instance_id, channel, channel_account_id')
      .eq('id', conversation_id).eq('owner_id', ownerId).maybeSingle()
    if (!conv || !(await recordVisible(access, 'conversation', conv.id))) return res.status(404).json({ error: 'Conversation not found', code: 'not_found' })
    contactId = conv.contact_id
    instanceId = conv.instance_id || instanceId
    channel = conv.channel || channel
    channelAccountId = conv.channel_account_id
  }
  if (!contactId) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })

  const { data: contact } = await db.from('contacts').select('id, name')
    .eq('id', contactId).eq('user_id', ownerId).maybeSingle()
  const threads = await messageFilter(access, contactId)
  if (!contact || !threads) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })

  // Team members restricted to some inboxes only get suggestions there.
  const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, ownerId)
  if (allowed && (!instanceId || !allowed.includes(instanceId))) {
    return res.status(403).json({ error: 'Access denied to this inbox', code: 'instance_forbidden' })
  }

  if (!(await checkPlanFeature(ownerId, 'allow_ai'))) {
    return res.status(403).json({
      error: 'Upgrade required',
      detail: 'AI Agents are available on Pro and Business plans.',
      upgrade_required: true,
    })
  }
  if (!(await getAIConfig())) return res.status(500).json({ error: 'AI is not configured', code: 'ai_not_configured' })

  let q = threads(db.from('messages').select('direction, content, type')
    .eq('user_id', ownerId).eq('contact_id', contactId).eq('channel', channel))
    .not('content', 'is', null)
    .order('created_at', { ascending: false })
    .limit(HISTORY)
  if (isExtraChannel(channel)) q = channelAccountId ? q.eq('channel_account_id', channelAccountId) : q.is('channel_account_id', null)
  else if (instanceId) q = q.eq('instance_id', instanceId)
  const { data: rows, error: msgErr } = await q
  if (msgErr) {
    console.error('[ai/suggest] history failed:', msgErr.message)
    return res.status(500).json({ error: 'Failed to load the conversation' })
  }
  const history = (rows || []).reverse()
    .map(m => ({ direction: m.direction as string, content: String(m.content || '').trim().slice(0, 1500) }))
    .filter(m => m.content && !MEDIA_PLACEHOLDER.test(m.content))
  if (!history.some(m => m.direction === 'inbound')) {
    return res.status(422).json({ error: 'No customer message to reply to', code: 'no_inbound' })
  }

  // Settings of this number (another channel: of the number chosen for its bots), else the first one.
  let cfg: { system_prompt?: string | null; company_name?: string | null; temperature?: number | null } = {}
  try {
    const { data: settings } = await db.from('ai_settings')
      .select('instance_id, system_prompt, company_name, temperature')
      .eq('user_id', ownerId)
    const list = settings || []
    let number = instanceId
    if (isExtraChannel(channel) && channelAccountId) {
      const { data: acc } = await db.from('channel_accounts').select('bot_settings').eq('id', channelAccountId).eq('user_id', ownerId).maybeSingle()
      number = normalizeBotSettings(acc?.bot_settings).config_instance_id
    }
    cfg = list.find(s => number && s.instance_id === number) || list.find(s => !s.instance_id) || list[0] || {}
  } catch { /* table missing → defaults */ }

  if (!(await consumeAiQuota(user.userId))) {
    return res.status(429).json({ error: 'Daily AI limit reached. Please try again tomorrow.', code: 'ai_daily_limit' })
  }

  const company = String(cfg.company_name || 'our company').slice(0, 200)
  const base = (cfg.system_prompt && String(cfg.system_prompt).slice(0, 8000)) ||
    `You are a helpful customer support assistant for ${company}. Be friendly and concise.`
  // Knowledge base articles relevant to the customer's last message (CRM support).
  const lastInbound = [...history].reverse().find(m => m.direction === 'inbound')?.content || ''
  const kb = await kbForMessage(ownerId, lastInbound).catch(() => null)
  const systemPrompt = `${base}\n\nYou are drafting the next reply a human support agent will send on WhatsApp. ` +
    'Reply in the language the customer uses. Output only the message text — no quotes, labels or explanations.' +
    (kb?.context ? `\n\n${kb.context}` : '')
  // CRM AI "sounds like the owner" (opt-in, Business): style profile + similar past replies.
  const tone = await (await import('@/lib/ai-crm/agent')).toneForAccount(ownerId, lastInbound)
  const transcript = history
    .map(m => `${m.direction === 'inbound' ? 'Customer' : 'Agent'}: ${m.content}`)
    .join('\n')
    .slice(-6000)

  try {
    const ai = await getAIClient({ maxRetries: 0 })
    const completion = await ai.client.chat.completions.create({
      model: ai.model,
      max_tokens: clampMaxTokens(SUGGEST_MAX_TOKENS, SUGGEST_MAX_TOKENS),
      temperature: clampTemperature(cfg.temperature),
      messages: [
        { role: 'system', content: tone ? `${systemPrompt}\n\n${tone}` : systemPrompt },
        { role: 'user', content: `${contact.name ? `Customer name: ${String(contact.name).slice(0, 100)}\n\n` : ''}${transcript}\n\nWrite the agent's next reply.` },
      ],
    })
    const raw = completion.choices?.[0]?.message?.content?.trim()
    if (!raw) {
      console.error('[ai/suggest] empty answer:', completion.choices?.[0]?.finish_reason)
      return res.status(502).json({ error: 'AI returned no suggestion', code: 'ai_unavailable' })
    }
    const reply = finishKbAnswer(raw, kb)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ suggestion: reply, reply })
  } catch (e: any) {
    console.error('[ai/suggest] error:', e?.message)
    return res.status(502).json({ error: 'AI request failed', code: 'ai_unavailable' })
  }
}
