// CRM journeys — connects the adapters of other areas (lib/journeys/adapters.ts)
// at integration. Server only: imported for its side effect by
// lib/journeys/server.ts, which every journeys API route and the runtime load,
// so availableAdapters() and runAdapter() see the same set everywhere.
//
//   channel.email / channel.sms / channel.instagram → lib/channels/server.ts sendOnChannel
//     (plan allow_omnichannel; same rules as the inbox: Meta 24 h window, text
//     limits, SMS opt-out). Opted-out contacts and suppressed email addresses
//     are skipped. SMS / email may start a thread with the account's first
//     active account of that channel, as the public API does; Instagram needs
//     the customer to have written first.
//   automation.sequence → lib/crm-automation/sequences.ts enroll (plan allow_sequences)
//
// Not connected (stays 'unavailable'): ai.agent — lib/ai-crm exports no hand-off
// entry; runAgentTurn() answers an inbound message, so the journey's hand-off
// step keeps falling back to a person.
//
// The other areas' modules are loaded lazily, inside the adapters.
import { setJourneyAdapter, type AdapterCall, type AdapterResult } from './adapters'

type Channel = 'email' | 'sms' | 'instagram'

const str = (v: unknown, max = 4096) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const fail = (error: string): AdapterResult => ({ ok: false, reason: 'failed', error })

async function sendOn(channel: Channel, call: AdapterCall): Promise<AdapterResult> {
  try {
    const { contact, userId, config } = call
    if (!contact.id) return fail('no_contact')
    const text = channel === 'email' ? str(config.body, 20000) : str(config.text)
    if (!text) return fail('empty')
    const { hasChFeature } = await import('@/lib/channels/plan')
    if (!(await hasChFeature(userId, 'allow_omnichannel'))) return { ok: false, reason: 'unavailable' }

    const { supabaseAdmin } = await import('@/lib/supabase')
    const { sendOnChannel, upsertChannelConversation } = await import('@/lib/channels/server')
    const { isPlaceholderPhone } = await import('@/lib/channels/types')
    const db = supabaseAdmin()
    const { data: c } = await db.from('contacts').select('id, phone, email, name, opted_out, is_blocked').eq('id', contact.id).eq('user_id', userId).maybeSingle()
    if (!c) return fail('contact_not_found')
    if (c.opted_out || c.is_blocked) return fail('opted_out')
    if (channel === 'email' && c.email) {
      const { data: sup, error: supErr } = await db.from('email_mkt_suppressions').select('email').eq('user_id', userId).eq('email', String(c.email).trim().toLowerCase()).limit(1)
      if (!supErr && sup?.length) return fail('suppressed')
    }

    // The contact's thread on this channel (most recent), else start one (SMS / email only).
    const { data: convs } = await db.from('conversation_assignments').select('id, channel_account_id, last_message_at')
      .eq('owner_id', userId).eq('contact_id', c.id).eq('channel', channel).not('channel_account_id', 'is', null)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1)
    let conversationId = (convs?.[0] as { id: string } | undefined)?.id || ''
    if (!conversationId) {
      if (channel === 'instagram') return fail('no_identity')
      const ext = channel === 'sms' ? (!isPlaceholderPhone(c.phone) && c.phone ? String(c.phone).replace(/\D/g, '') : '') : (c.email ? String(c.email).trim().toLowerCase() : '')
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

    const r = await sendOnChannel({ ownerId: userId, actorId: userId, conversationId, text })
    if (r.ok) return { ok: true, detail: { channel, message_id: r.id, conversation_id: conversationId } }
    return r.code === 'not_migrated' ? { ok: false, reason: 'unavailable' } : fail(r.error ? `${r.code}: ${r.error}`.slice(0, 300) : r.code)
  } catch (e) {
    console.warn(`[journeys] ${channel} adapter failed:`, (e as Error)?.message)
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

setJourneyAdapter('channel.email', call => sendOn('email', call))
setJourneyAdapter('channel.sms', call => sendOn('sms', call))
setJourneyAdapter('channel.instagram', call => sendOn('instagram', call))
setJourneyAdapter('automation.sequence', enrollInSequence)
