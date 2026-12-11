// CRM journeys — connects the adapters of other areas (lib/journeys/adapters.ts)
// at integration. Server only: imported for its side effect by
// lib/journeys/server.ts, which every journeys API route and the runtime load,
// so availableAdapters() and runAdapter() see the same set everywhere.
//
// Before any channel step runs, lib/journeys/effects.ts applies the same
// pre-send gate as WhatsApp steps (frequency caps across journeys and
// channels, opt-out, quiet hours / Ramadan windows).
//
//   channel.email → lib/email-marketing/server.ts sendMarketingEmail: the
//     step's subject, branded layout with footer + unsubscribe link and
//     List-Unsubscribe headers, suppression list, plan allow_email_marketing,
//     the monthly max_email_sends_month allowance shared with campaigns.
//     Open / click tracked per step (email_mkt_single_sends, migration 335):
//     bare URLs in the body become tracked links; /api/journeys/:id/stats
//     adds emailed / opened / clicked to the step.
//   channel.sms / channel.instagram → lib/channels/server.ts sendOnChannel
//     (plan allow_omnichannel; same rules as the inbox: Meta 24 h window, text
//     limits, SMS opt-out) as a marketing send: the SMS carries the localized
//     "Reply STOP to opt out" line (lib/channels/sms-compliance.ts withSmsOptOutLine,
//     contact's language → account default → en). SMS may start a thread with the account's first
//     active SMS account, as the public API does; Instagram needs the customer
//     to have written first.
//   automation.sequence → lib/crm-automation/sequences.ts enroll (plan allow_sequences)
//
//   ai.agent → lib/ai-crm/agent.ts startAgentForContact: the AI sales agent
//     writes the first message towards the step's instruction (config.note) on
//     config.ai_channel (default WhatsApp) and keeps it as its goal for the
//     customer's replies — plan allow_ai_agent, AI quotas, the contact's AI /
//     marketing opt-out, working hours, daily cap, review mode and guardrails
//     all apply. When it cannot, the step falls back to a person (effects.ts).
//
// The other areas' modules are loaded lazily, inside the adapters.
import { setJourneyAdapter, type AdapterCall, type AdapterResult } from './adapters'

type Channel = 'sms' | 'instagram'

const str = (v: unknown, max = 4096) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const fail = (error: string): AdapterResult => ({ ok: false, reason: 'failed', error })

/** Contact row for a send; null reason when it may not receive marketing. */
async function sendableContact(userId: string, contactId: string | null) {
  if (!contactId) return { error: 'no_contact' } as const
  const { supabaseAdmin } = await import('@/lib/supabase')
  const db = supabaseAdmin()
  const { data: c } = await db.from('contacts').select('id, phone, email, name, opted_out, is_blocked').eq('id', contactId).eq('user_id', userId).maybeSingle()
  if (!c) return { error: 'contact_not_found' } as const
  if (c.opted_out || c.is_blocked) return { error: 'opted_out' } as const
  return { db, c: c as { id: string; phone: string; email: string | null; name: string | null } }
}

async function sendEmailStep(call: AdapterCall): Promise<AdapterResult> {
  try {
    const subject = str(call.config.subject, 300)
    const body = str(call.config.body, 5000)
    if (!subject || !body) return fail('empty')
    const got = await sendableContact(call.userId, call.contact.id)
    if ('error' in got) return fail(got.error as string)
    if (!got.c.email) return fail('no_email')
    const { sendMarketingEmail } = await import('@/lib/email-marketing/server')
    // Open / click tracking per step (migration 335): the enrolment's version ties the send to the builder's stats.
    let journeyVersion: number | null = null
    if (call.enrolmentId) {
      const { data: en } = await got.db.from('journey_enrolments').select('version').eq('id', call.enrolmentId).maybeSingle()
      journeyVersion = Number((en as { version?: number } | null)?.version) || null
    }
    const r = await sendMarketingEmail(got.db, {
      ownerId: call.userId, email: got.c.email, name: got.c.name, subject, body,
      track: { journeyId: call.journeyId, journeyVersion, nodeId: call.nodeId || null, enrolmentId: call.enrolmentId, contactId: got.c.id },
    })
    if (r.ok) return { ok: true, detail: { channel: 'email', provider_message_id: r.providerMessageId } }
    return fail(r.error ? `${r.code}: ${r.error}`.slice(0, 300) : r.code)
  } catch (e) {
    console.warn('[journeys] email adapter failed:', (e as Error)?.message)
    return fail((e as Error)?.message || 'error')
  }
}

async function sendOn(channel: Channel, call: AdapterCall): Promise<AdapterResult> {
  try {
    const { userId, config } = call
    const text = str(config.text)
    if (!text) return fail('empty')
    const { hasChFeature } = await import('@/lib/channels/plan')
    if (!(await hasChFeature(userId, 'allow_omnichannel'))) return { ok: false, reason: 'unavailable' }
    const got = await sendableContact(userId, call.contact.id)
    if ('error' in got) return fail(got.error as string)
    const { db, c } = got

    const { sendOnChannel, upsertChannelConversation } = await import('@/lib/channels/server')
    const { isPlaceholderPhone } = await import('@/lib/channels/types')
    // The contact's thread on this channel (most recent), else start one (SMS only).
    const { data: convs } = await db.from('conversation_assignments').select('id, channel_account_id, last_message_at')
      .eq('owner_id', userId).eq('contact_id', c.id).eq('channel', channel).not('channel_account_id', 'is', null)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1)
    let conversationId = (convs?.[0] as { id: string } | undefined)?.id || ''
    if (!conversationId) {
      if (channel === 'instagram') return fail('no_identity')
      const ext = !isPlaceholderPhone(c.phone) && c.phone ? String(c.phone).replace(/\D/g, '') : ''
      if (!ext) return fail('no_identity')
      const { data: accs } = await db.from('channel_accounts').select('*').eq('user_id', userId).eq('channel', channel).neq('status', 'disabled').order('created_at').limit(1)
      const acc = accs?.[0] as Parameters<typeof upsertChannelConversation>[1] | undefined
      if (!acc) return { ok: false, reason: 'unavailable' }
      await db.from('channel_identities').upsert(
        { user_id: userId, contact_id: c.id, channel, channel_account_id: acc.id, external_id: ext, display_name: c.name || null },
        { onConflict: 'channel_account_id,external_id', ignoreDuplicates: true },
      )
      conversationId = (await upsertChannelConversation(db, acc, c.id, { reopen: false })) || ''
      if (!conversationId) return fail('conversation_failed')
    }

    // marketing: refused for opted-out contacts; SMS gets the localized "Reply STOP to opt out" line.
    const r = await sendOnChannel({ ownerId: userId, actorId: userId, conversationId, text, marketing: true, extraMeta: { source: 'journey' } })
    if (r.ok) return { ok: true, detail: { channel, message_id: r.id, conversation_id: conversationId } }
    return r.code === 'not_migrated' ? { ok: false, reason: 'unavailable' } : fail(r.error ? `${r.code}: ${r.error}`.slice(0, 300) : r.code)
  } catch (e) {
    console.warn(`[journeys] ${channel} adapter failed:`, (e as Error)?.message)
    return fail((e as Error)?.message || 'error')
  }
}

async function handToAgent(call: AdapterCall): Promise<AdapterResult> {
  try {
    if (!call.contact.id) return fail('no_contact')
    const { isChannel } = await import('@/lib/channels/types')
    const channel = isChannel(call.config.ai_channel) ? call.config.ai_channel : 'whatsapp'
    if (channel !== 'whatsapp') {
      const { hasChFeature } = await import('@/lib/channels/plan')
      if (!(await hasChFeature(call.userId, 'allow_omnichannel'))) return { ok: false, reason: 'unavailable' }
    }
    const { startAgentForContact } = await import('@/lib/ai-crm/agent')
    const r = await startAgentForContact({
      ownerId: call.userId, contactId: call.contact.id, goal: str(call.config.note, 1000), channel,
      journeyId: call.journeyId, enrolmentId: call.enrolmentId,
    })
    if (r.ok) return { ok: true, detail: { channel: r.channel, run_id: r.runId, sent: r.sent, pending_review: r.pendingReview, message_id: r.messageId } }
    return r.reason === 'plan' ? { ok: false, reason: 'unavailable' } : fail(r.error ? `${r.reason}: ${r.error}`.slice(0, 300) : r.reason)
  } catch (e) {
    console.warn('[journeys] ai.agent adapter failed:', (e as Error)?.message)
    return fail((e as Error)?.message || 'error')
  }
}

async function enrollInSequence(call: AdapterCall): Promise<AdapterResult> {
  try {
    const sequenceId = str(call.config.sequence_id, 100)
    if (!sequenceId) return fail('sequence_required')
    if (!call.contact.id) return fail('no_contact')
    const { supabaseAdmin } = await import('@/lib/supabase')
    const { automationPlanFor } = await import('@/lib/crm-automation/server')
    const { enroll } = await import('@/lib/crm-automation/sequences')
    const r = await enroll(supabaseAdmin(), {
      ownerId: call.userId, plan: await automationPlanFor(call.userId), sequenceId, contactId: call.contact.id, by: 'rule',
    })
    if (r.ok) return { ok: true, detail: { sequence_id: sequenceId, enrollment_id: r.enrollment.id } }
    if (r.code === 'already_enrolled') return { ok: true, detail: { sequence_id: sequenceId, already_enrolled: true } }
    return fail(r.code)
  } catch (e) {
    console.warn('[journeys] sequence adapter failed:', (e as Error)?.message)
    return fail((e as Error)?.message || 'error')
  }
}

setJourneyAdapter('channel.email', sendEmailStep)
setJourneyAdapter('channel.sms', call => sendOn('sms', call))
setJourneyAdapter('channel.instagram', call => sendOn('instagram', call))
setJourneyAdapter('automation.sequence', enrollInSequence)
setJourneyAdapter('ai.agent', handToAgent)
