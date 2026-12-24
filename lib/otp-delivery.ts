// What became of a one-time code after WhatsApp took it. Codes are never stored
// as chat messages, so their reports ("delivered", "failed") are kept on the
// otp_codes row (migration 564), without the code. Server only.
import { supabaseAdmin } from './supabase'
import { canTransition, normalizeStatus, type DeliveryStatus } from './campaign-counters'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { emitWebhookEvent } from './outgoing-webhooks'
import { logSendFailure } from './message-logs/record'
import { CODE_TEXT, phoneVariants } from './wa-smart-send'

type Db = ReturnType<typeof supabaseAdmin>

/** Meta: the message cannot be delivered to this number (mostly: no WhatsApp on it). */
const UNREACHABLE = '131026'

/** Remember which WhatsApp message carried a code. A failure here never fails the code. */
export async function noteCodeSent(db: Db, otpId: string, p: { messageId: string | null; instanceId: string; source: 'api' | 'portal' }): Promise<void> {
  const { error } = await db.from('otp_codes')
    .update({ wa_message_id: p.messageId, instance_id: p.instanceId, source: p.source, delivery_status: 'sent', delivery_at: new Date().toISOString() }).eq('id', otpId)
  if (!error) return
  if (isMissingDbObject(error)) warnMissingOnce('otp_codes.wa_message_id (migration 564)', error)
  else console.error('[otp] message id not stored:', error.message)
}

/**
 * A report of WhatsApp about a message that has no messages row: when it was a
 * code, keep the new state, tell the account's webhooks and log a failure.
 * Only codes of `userId` sent from `instanceIds` count. True when it was a code.
 */
export async function recordCodeStatus(db: Db, p: {
  userId: string; instanceIds: string[]; messageId: string; status: unknown
  error?: { code?: string | number | null; message?: string | null } | null
}): Promise<boolean> {
  const next = normalizeStatus(p.status)
  if (!next || !p.messageId || !p.instanceIds.length) return false
  const { data, error } = await db.from('otp_codes').select('id, phone, source, instance_id, delivery_status')
    .eq('wa_message_id', p.messageId).eq('user_id', p.userId).in('instance_id', p.instanceIds).limit(1)
  if (error) {
    if (!isMissingDbObject(error)) console.error('[otp] delivery report:', error.message)
    return false
  }
  const row = data?.[0] as { id: string; phone: string; source: string | null; instance_id: string; delivery_status: DeliveryStatus | null } | undefined
  if (!row) return false
  if (!canTransition(row.delivery_status, next)) return true
  const err = next === 'failed' ? { code: p.error?.code ?? null, message: p.error?.message ?? null } : null
  let up = db.from('otp_codes').update({ delivery_status: next, delivery_error: err, delivery_at: new Date().toISOString() }).eq('id', row.id)
  // Two reports at the same moment: only one of them moves the state.
  up = row.delivery_status ? up.eq('delivery_status', row.delivery_status) : up.is('delivery_status', null)
  const { data: moved } = await up.select('id')
  if (!moved?.length || next === 'pending' || next === 'sent') return true
  const to = String(row.phone || '').replace(/\D/g, '')
  if (next === 'failed') {
    await logSendFailure({
      userId: p.userId, source: row.source === 'portal' ? 'notification' : 'api', endpoint: row.source === 'portal' ? null : '/api/v1/otp',
      to, instanceId: row.instance_id, errorCode: err?.code, errorMessage: err?.message, content: CODE_TEXT,
    })
  }
  await emitWebhookEvent(p.userId, 'message_status', {
    message_id: p.messageId, id: null, otp_id: row.id, status: next, to, contact_id: null, campaign_id: null, instance_id: row.instance_id,
    ...(err ? { error: err } : {}),
  })
  return true
}

/**
 * Whether the last message of this account to `phone` failed in the past 24
 * hours because WhatsApp cannot reach the number. The next one is still sent
 * (the person may have fixed it); the caller only hears about it. Never throws.
 */
export async function unreachableLately(db: Db, userId: string, phone: string): Promise<boolean> {
  try {
    const since = new Date(Date.now() - 86400_000).toISOString()
    const forms = phoneVariants(phone)
    const [msg, code] = await Promise.all([
      db.from('messages').select('created_at, status, meta').eq('user_id', userId).eq('direction', 'outbound').gte('created_at', since)
        .in('to_phone', forms).order('created_at', { ascending: false }).limit(1),
      db.from('otp_codes').select('created_at, delivery_status, delivery_error').eq('user_id', userId).in('phone', forms).gte('created_at', since)
        .not('wa_message_id', 'is', null).order('created_at', { ascending: false }).limit(1),
    ])
    if (msg.error || code.error) return false
    const m = msg.data?.[0] as { created_at: string; status: string; meta: { error_code?: unknown } | null } | undefined
    const c = code.data?.[0] as { created_at: string; delivery_status: string; delivery_error: { code?: unknown } | null } | undefined
    const last = m && c ? (Date.parse(m.created_at) > Date.parse(c.created_at) ? { m } : { c }) : { m, c }
    if (last.m) return last.m.status === 'failed' && String(last.m.meta?.error_code ?? '') === UNREACHABLE
    if (last.c) return last.c.delivery_status === 'failed' && String(last.c.delivery_error?.code ?? '') === UNREACHABLE
    return false
  } catch (e) {
    console.error('[otp] earlier delivery not checked:', (e as Error)?.message)
    return false
  }
}
