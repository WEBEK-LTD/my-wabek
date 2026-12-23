// Bots and AI on the extra channels — server side. Called once per stored
// inbound message by handleChannelInbound (./server.ts). Never throws.
//
// Same order as the WhatsApp webhook, limited to what the account turned on
// for this channel account (channel_accounts.bot_settings, ./bot-routing.ts):
//   1. opt-out / opt-in keyword (SMS: ./sms-compliance, already done by the caller)
//   2. observers — CRM automation (routing, sequences, no-reply watch) and the
//      CRM AI observer (transcription, analysis); journeys "wait for reply"
//   3. chatbot flows (keyword / first message / any message flows set to "all numbers")
//   4. AI: the CRM AI sales agent and / or the plain AI auto-reply, with the AI
//      settings / agent configuration of the chosen WhatsApp number
// Replies go out through sendOnChannel (composer limits, Meta 24 h window —
// bots never use the HUMAN_AGENT tag, email threaded + quoted, SMS opt-out).
// Plans: allow_omnichannel here; allow_chatbot / allow_ai / allow_ai_agent and
// the AI quotas inside the engines, exactly as on WhatsApp.
// WhatsApp automation flows (automation-engine: templates, WhatsApp-only
// steps) do not run on these channels.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { matchOptKeyword } from '@/lib/opt-out-keywords'
import { CHANNEL_LIMITS, isPlaceholderPhone } from './types'
import { anyReplyBot, normalizeBotSettings, routeChannelInbound, splitForChannel, CHANNEL_BOT_KEYS } from './bot-routing'
import { channelInstance, type ChannelBotTarget } from './bot-target'
import { keywordLang, pickSmsLang, smsOptConfirmation } from './sms-compliance'
import type { ChannelAccount } from './server'
import type { InboundMessage } from './core'
import { endWatchOf } from '@/lib/crm-automation/noreply'

export interface BotSendResult { ok: boolean; messageId: string | null; error?: string }

/**
 * An automated text on a channel conversation: split to the channel's
 * composer limit (at most 3 parts; email one), the first email part quotes
 * the customer's message.
 */
export async function sendBotTextOnChannel(p: {
  ownerId: string; target: ChannelBotTarget; text: string
  source: 'chatbot' | 'ai_assistant' | 'notification'; extraMeta?: Record<string, unknown>
}): Promise<BotSendResult> {
  const { sendOnChannel } = await import('./server')
  const parts = splitForChannel(p.text, CHANNEL_LIMITS[p.target.channel].maxText, p.target.channel === 'email' ? 1 : 3, p.target.channel)
  if (!parts.length) return { ok: false, messageId: null, error: 'empty' }
  let first: string | null = null
  for (let i = 0; i < parts.length; i++) {
    const r = await sendOnChannel({
      ownerId: p.ownerId, actorId: p.ownerId, conversationId: p.target.conversationId, text: parts[i],
      source: p.source, extraMeta: p.extraMeta, quoteLast: p.target.channel === 'email' && i === 0,
    })
    if (!r.ok) return first ? { ok: true, messageId: first } : { ok: false, messageId: r.id || null, error: r.code }
    first = first || r.id
  }
  return { ok: true, messageId: first }
}

/** Channel conversation + settings → the virtual instance the engines take (null when the account / conversation is gone). */
export async function channelBotTarget(ownerId: string, conversationId: string): Promise<ChannelBotTarget | null> {
  const db = supabaseAdmin()
  const { data: conv } = await db.from('conversation_assignments').select('id, channel, channel_account_id').eq('id', conversationId).eq('owner_id', ownerId).maybeSingle()
  if (!conv?.channel_account_id) return null
  const { data: acc } = await db.from('channel_accounts').select('id, channel, bot_settings').eq('id', conv.channel_account_id).eq('user_id', ownerId).maybeSingle()
  if (!acc) return null
  const s = normalizeBotSettings((acc as { bot_settings?: unknown }).bot_settings)
  return { channel: acc.channel, accountId: acc.id, conversationId, configInstanceId: await ownInstance(ownerId, s.config_instance_id) }
}

/** The WhatsApp number id when it belongs to the account. */
async function ownInstance(ownerId: string, id: string | null): Promise<string | null> {
  if (!id) return null
  const { data } = await supabaseAdmin().from('whatsapp_instances').select('id').eq('id', id).eq('user_id', ownerId).maybeSingle()
  return (data?.id as string | undefined) || null
}

export async function runChannelBots(p: {
  acc: ChannelAccount
  contact: { id: string; phone: string; name: string | null; opted_out: boolean }
  msg: InboundMessage
  messageRowId: string
  conversationId: string
  /** Stored text (a placeholder like "[image]" for a file without caption: nothing a bot answers). */
  content: string
  mediaType: string | null
  mediaUrl: string | null
  deadline: number
  /** SMS: the message was a STOP / START keyword (already handled). */
  smsKeywordHandled: boolean
}): Promise<void> {
  const { acc, contact, msg } = p
  try {
    const settings = normalizeBotSettings((acc as ChannelAccount & { bot_settings?: unknown }).bot_settings)
    // Nothing turned on (the default): no plan lookup, nothing changes.
    if (!CHANNEL_BOT_KEYS.some(k => settings[k])) return
    const ownerId = acc.user_id
    const { hasChFeature } = await import('./plan')
    const optKeyword = acc.channel === 'sms' ? (p.smsKeywordHandled ? 'opt_out' : null) : matchOptKeyword(msg.text)
    const decision = routeChannelInbound({
      channel: acc.channel, settings, omnichannel: await hasChFeature(ownerId, 'allow_omnichannel'), echo: !!msg.echo,
      optKeyword, contactOptedOut: contact.opted_out, automatedEmail: !!msg.automated, metaStandardWindow: true,
    })
    const target: ChannelBotTarget = { channel: acc.channel, accountId: acc.id, conversationId: p.conversationId, configInstanceId: null }

    // 1. Opt-out / opt-in keyword on a channel where a bot answers.
    if (decision.optKeyword && acc.channel !== 'sms' && optKeyword) await handleChannelOptKeyword(acc, contact, msg, target, optKeyword)

    // 2. Observers (never reply).
    if (decision.aiInsights) {
      const { aiInboundObserve } = await import('@/lib/ai-crm/inbound')
      await aiInboundObserve({ ownerId, contactId: contact.id, messageId: p.messageRowId, type: p.mediaType || 'text', mediaUrl: p.mediaUrl })
    }
    if (decision.automation) {
      const { crmAutomationInbound } = await import('@/lib/crm-automation/inbound')
      await crmAutomationInbound({ ownerId, instanceId: null, channelAccountId: acc.id, contactId: contact.id, messageId: p.messageRowId, text: msg.text })
    }
    if (decision.optKeyword) await endWatchOf(p.messageRowId) // recorded and confirmed: nothing to answer
    if (decision.skipped) {
      if (decision.skipped !== 'off' && decision.skipped !== 'echo') console.log(`[channels/bots] ${acc.channel} no reply: ${decision.skipped}`)
      return
    }
    // A reply a running journey waits for goes to that journey only.
    if (decision.automation) {
      const { handleJourneyReply } = await import('@/lib/journeys/inbound')
      if (await handleJourneyReply({ userId: ownerId, from: isPlaceholderPhone(contact.phone) ? '0' : contact.phone, text: msg.text, contactId: contact.id })) return endWatchOf(p.messageRowId)
    }
    if (!anyReplyBot(settings) || await isAccountSuspended(ownerId)) return

    target.configInstanceId = decision.ai !== 'off' ? await ownInstance(ownerId, settings.config_instance_id) : null
    const instance = channelInstance(ownerId, target)
    const { createPlanCheck } = await import('@/lib/bot-guard')
    const planCheck = createPlanCheck()
    const message = p.content
    const contactName = contact.name || undefined

    // 3. Chatbot flows.
    if (decision.chatbot) {
      const { processChatbotMessage } = await import('@/lib/chatbot-engine')
      const handled = await processChatbotMessage({
        userId: ownerId, instanceId: acc.id, instance, from: contact.phone, message, contactName, contactId: contact.id, deadline: p.deadline, planCheck,
      })
      if (handled) return
    }

    // 4. AI (agent and / or plain reply) with the chosen WhatsApp number's settings.
    if (decision.ai !== 'off' && target.configInstanceId) {
      const { loadInstanceAISettings, processAIReply } = await import('@/lib/ai-engine')
      const aiSettings = await loadInstanceAISettings(ownerId, target.configInstanceId)
      if (!aiSettings?.is_enabled) return
      await processAIReply({
        userId: ownerId, instanceId: acc.id, instance, from: contact.phone, message, contactName, contactId: contact.id,
        deadline: p.deadline, planCheck, settings: aiSettings, agentMode: decision.ai,
      })
    }
  } catch (e) {
    console.error(`[channels/bots] ${acc.channel} pipeline failed:`, (e as Error)?.message)
  }
}

/**
 * STOP / START on Instagram / Messenger / Telegram / email (only where a bot
 * answers): contacts.opted_out, one confirmation when it changed, consent log
 * + outgoing webhook. A START never fires WhatsApp opt-in flows.
 */
async function handleChannelOptKeyword(acc: ChannelAccount, contact: { id: string; phone: string; opted_out: boolean }, msg: InboundMessage, target: ChannelBotTarget, kind: 'opt_out' | 'opt_in'): Promise<void> {
  try {
    const optedOut = kind === 'opt_out'
    const changed = contact.opted_out !== optedOut
    const { error } = await supabaseAdmin().from('contacts').update({ opted_out: optedOut, updated_at: new Date().toISOString() }).eq('user_id', acc.user_id).eq('id', contact.id)
    if (error) { console.error('[channels/bots] opt-out update failed:', error.message); return }
    contact.opted_out = optedOut
    if (!changed) return
    await sendBotTextOnChannel({ ownerId: acc.user_id, target, text: smsOptConfirmation(kind, pickSmsLang(keywordLang(msg.text))), source: 'notification', extraMeta: { keyword: kind } })
    const { onSubscriptionChanged } = await import('@/lib/opt-out')
    await onSubscriptionChanged({
      userId: acc.user_id, phone: isPlaceholderPhone(contact.phone) ? '' : contact.phone, contactId: contact.id,
      optedOut, source: 'keyword', channel: acc.channel, channelAccountId: acc.id,
    })
  } catch (e) {
    console.error('[channels/bots] keyword handling failed:', (e as Error)?.message)
  }
}
