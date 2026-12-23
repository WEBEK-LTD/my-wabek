// One hook for the inbound message paths (Cloud API webhook + WhatsApp Web
// events): attribution, COD answers, payment receipts. Never throws, and
// returns true when the message was a COD answer (the bots then stay quiet).
import { supabaseAdmin } from '@/lib/supabase'
import { parseReferral } from './logic'
import { recordAdReferral, recordLinkRef } from './attribution'
import { handleCodInbound } from './cod'
import { maybeQueueReceipt } from './receipts'

export interface QwInbound {
  userId: string
  instanceId: string
  provider: 'cloud_api' | 'wa_web'
  from: string
  contactId: string | null
  waMessageId: string | null
  messageRowId: string | null
  type: string
  text: string | null
  mediaUrl?: string | null
  mimeType?: string | null
  /** Cloud API `referral` object (Click-to-WhatsApp ads). */
  referral?: unknown
  /** Interactive button reply id / template quick-reply payload. */
  buttonPayload?: string | null
  buttonText?: string | null
}

export async function handleQuickWinsInbound(m: QwInbound): Promise<boolean> {
  const db = supabaseAdmin()
  try {
    const referral = parseReferral(m.referral)
    if (referral) await recordAdReferral(db, { userId: m.userId, contactId: m.contactId, instanceId: m.instanceId, waMessageId: m.waMessageId, referral })
    else if (m.text) await recordLinkRef(db, { userId: m.userId, contactId: m.contactId, instanceId: m.instanceId, waMessageId: m.waMessageId, text: m.text })
  } catch (e) {
    console.error('[crm-qw] attribution error:', (e as Error)?.message)
  }
  try {
    if ((m.text || m.buttonPayload || m.mediaUrl) && await handleCodInbound({ userId: m.userId, from: m.from, text: m.text, buttonPayload: m.buttonPayload, buttonText: m.buttonText })) return true
  } catch (e) {
    console.error('[crm-qw] COD reply error:', (e as Error)?.message)
  }
  try {
    if (m.mediaUrl) await maybeQueueReceipt({ userId: m.userId, instanceId: m.instanceId, contactId: m.contactId, phone: m.from, messageRowId: m.messageRowId, mediaUrl: m.mediaUrl, mimeType: m.mimeType || null, type: m.type })
  } catch (e) {
    console.error('[crm-qw] receipt queue error:', (e as Error)?.message)
  }
  return false
}
