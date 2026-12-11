// Consent log (#100): an append-only record of each opt-in / withdrawal per
// contact — source, time, channel, the text shown and the law — for Saudi
// PDPL, Turkish KVKK and Egypt PDPL evidence. Server-side only; never throws.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import { govPlanOf } from './audit'
import { govSettings } from './settings'
import { CONSENT_CHANNELS, CONSENT_PURPOSES, PRIVACY_LAWS, type ConsentChannel, type ConsentPurpose } from './privacy-logic'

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
  userId: string; phone: string; contactId?: string | null; optedOut: boolean; source: 'keyword' | 'api' | 'dashboard'; instanceId?: string | null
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
    source: p.source === 'keyword' ? (sms ? 'SMS keyword' : 'WhatsApp keyword') : p.source === 'api' ? 'API' : 'Dashboard',
    textShown: p.source === 'keyword' ? null : undefined,
    evidence: p.instanceId ? { instance_id: p.instanceId } : sms && p.channelAccountId ? { channel_account_id: p.channelAccountId } : null,
  })
}
