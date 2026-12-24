// Consent log (#100): an append-only record of each opt-in / withdrawal per
// contact — source, time, channel, the text shown and the law — for Saudi
// PDPL, Turkish KVKK and Egypt PDPL evidence. Server-side only; never throws.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import { phoneVariants } from '../wa-smart-send'
import { govPlanOf } from './audit'
import { govSettings } from './settings'
import { CONSENT_CHANNELS, CONSENT_PURPOSES, PRIVACY_LAWS, type ConsentChannel, type ConsentPurpose } from './privacy-logic'
import { newContact } from '../outgoing-webhooks'

let missingUntil = 0

export interface ConsentInput {
  ownerId: string
  contactId?: string | null
  phone?: string | null
  status: 'granted' | 'withdrawn'
  channel?: ConsentChannel
  purpose?: ConsentPurpose
  source?: string | null
  textShown?: string | null
  law?: string | null
  evidence?: Record<string, unknown> | null
  recordedBy?: string | null
  ip?: string | null
}

/** Stores one consent event. Returns the row id, or null (plan without the privacy center, table missing, error). */
export async function recordConsent(c: ConsentInput, opts: { skipPlanCheck?: boolean } = {}): Promise<string | null> {
  if (missingUntil > Date.now()) return null
  try {
    if (!opts.skipPlanCheck && !(await govPlanOf(c.ownerId)).allow_privacy_center) return null
    const s = await govSettings(c.ownerId)
    const law = c.law && (PRIVACY_LAWS as readonly string[]).includes(c.law) ? c.law : (s.privacy_laws?.[0] || null)
    const { data, error } = await supabaseAdmin().from('consent_records').insert({
      user_id: c.ownerId,
      contact_id: c.contactId || null,
      phone: c.phone ? String(c.phone).replace(/[^\d+]/g, '').slice(0, 20) || null : null,
      status: c.status,
      channel: c.channel && (CONSENT_CHANNELS as readonly string[]).includes(c.channel) ? c.channel : 'whatsapp',
      purpose: c.purpose && (CONSENT_PURPOSES as readonly string[]).includes(c.purpose) ? c.purpose : 'marketing',
      source: c.source ? String(c.source).slice(0, 200) : null,
      text_shown: (c.textShown ?? s.consent_text) ? String(c.textShown ?? s.consent_text).slice(0, 2000) : null,
      law,
      evidence: c.evidence || null,
      recorded_by: c.recordedBy || null,
      ip_address: c.ip ? String(c.ip).slice(0, 64) : null,
    }).select('id').single()
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('consent_records (240)', error); missingUntil = Date.now() + 5 * 60_000 }
      else console.error('[consent] insert failed:', error.message)
      return null
    }
    return (data as { id: string }).id
  } catch (e) {
    console.error('[consent] error:', e)
    return null
  }
}

/**
 * Hook for lib/opt-out.ts onSubscriptionChanged: an opt-out keyword, an API
 * call or a dashboard toggle becomes a consent withdrawal / grant.
 */
export async function recordConsentChange(p: {
  userId: string; phone: string; contactId?: string | null; optedOut: boolean; source: 'keyword' | 'api' | 'dashboard' | 'portal'; instanceId?: string | null
  channel?: 'whatsapp' | 'sms' | 'instagram' | 'messenger' | 'telegram' | 'email'; channelAccountId?: string | null
}): Promise<void> {
  // The consent log knows WhatsApp and SMS keywords; another channel's keyword is logged as an SMS-style channel keyword.
  const sms = !!p.channel && p.channel !== 'whatsapp'
  await recordConsent({
    ownerId: p.userId,
    contactId: p.contactId || null,
    phone: p.phone,
    status: p.optedOut ? 'withdrawn' : 'granted',
    channel: p.source === 'keyword' ? (sms ? 'sms' : 'whatsapp') : p.source === 'api' ? 'api' : 'web',
    purpose: 'marketing',
    source: p.source === 'keyword' ? (sms ? 'SMS keyword' : 'WhatsApp keyword') : p.source === 'api' ? 'API' : p.source === 'portal' ? 'Customer portal' : 'Dashboard',
    textShown: p.source === 'keyword' ? null : undefined,
    evidence: p.instanceId ? { instance_id: p.instanceId } : sms && p.channelAccountId ? { channel_account_id: p.channelAccountId } : null,
  })
}

/**
 * A consent recorded by hand or through the API decides about marketing
 * messages like STOP / START does. Call it before recordConsent.
 * Withdrawn: the person is unsubscribed (a number without a contact becomes an
 * unsubscribed contact). Granted: subscribed again, but only when the
 * withdrawal came from here too — who unsubscribed themselves writes START.
 */
export async function applyMarketingConsent(p: {
  ownerId: string; contactId?: string | null; phone: string; status: 'granted' | 'withdrawn'; purpose: string; via: 'dashboard' | 'api'
}): Promise<{ contactId: string | null; optedOut: boolean }> {
  const db = supabaseAdmin(), optedOut = p.status === 'withdrawn'
  const found = db.from('contacts').select('id, opted_out').eq('user_id', p.ownerId)
  const { data, error } = await (p.contactId ? found.eq('id', p.contactId) : found.in('phone', phoneVariants(p.phone)))
  if (error) throw error
  const contacts = (data || []) as { id: string; opted_out: boolean | null }[]
  const contactId = contacts[0]?.id || null
  const change = contacts.filter(c => (c.opted_out === true) !== optedOut).map(c => c.id)
  const state = { contactId, optedOut: contacts.some(c => c.opted_out) }
  if (p.purpose !== 'marketing' && p.purpose !== 'all') return state

  let created: string | null = null
  if (!contacts.length && optedOut) {
    const { data: row, error: e } = await db.from('contacts').insert({ user_id: p.ownerId, phone: p.phone.replace(/\D/g, ''), opted_out: true }).select('id').single()
    if (e) throw e
    created = (row as { id: string }).id
    await newContact(p.ownerId, { id: created, phone: p.phone.replace(/\D/g, '') }, 'consent')
  } else if (!change.length) return state
  else {
    if (!optedOut) {
      const { data: last, error: e } = await db.from('consent_records').select('recorded_by').eq('user_id', p.ownerId).in('contact_id', change)
        .eq('status', 'withdrawn').in('purpose', ['marketing', 'all']).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (e) throw e
      if (!last?.recorded_by) return state
    }
    const { error: e } = await db.from('contacts').update({ opted_out: optedOut, updated_at: new Date().toISOString() }).eq('user_id', p.ownerId).in('id', change)
    if (e) throw e
  }
  if (created) {
    const { recordContactSource } = await import('../crm/source')
    await recordContactSource(db, p.ownerId, [created], p.via === 'api' ? 'api' : 'manual')
  }
  const { onSubscriptionChanged } = await import('../opt-out')
  await onSubscriptionChanged({ userId: p.ownerId, phone: p.phone, contactId: created || contactId, optedOut, source: p.via, logged: true })
  return { contactId: created || contactId, optedOut }
}
