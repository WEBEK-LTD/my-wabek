// Google Play Real-time developer notifications — the work behind
// pages/api/billing/google-notifications.ts (kept here so it is unit-tested).
import type { SupabaseClient } from '@supabase/supabase-js'
import { GOOGLE_PLAY_PACKAGE, GooglePlayError, googlePlayConfigured } from './google-play-api'
import { applyGooglePurchase } from './google-iap'
import { decodeRtdn, sha256Hex } from './google-state'

export interface RtdnResult { status: number; body: Record<string, unknown> }

/**
 * Decode → dedupe by Pub/Sub messageId → re-read the purchase from the Play
 * API → apply. 2xx = done (Pub/Sub stops), 5xx = retry later, 400 = malformed.
 */
export async function handleRtdn(db: SupabaseClient, body: unknown, opts: { fetchImpl?: typeof fetch; configured?: boolean } = {}): Promise<RtdnResult> {
  let msg
  try {
    msg = decodeRtdn(body)
  } catch (e) {
    return { status: 400, body: { error: (e as Error).message } }
  }
  if (msg.packageName && msg.packageName !== GOOGLE_PLAY_PACKAGE) return { status: 200, body: { ignored: 'other app' } }
  if (msg.kind === 'test') {
    console.log('[google-notifications] test notification received')
    return { status: 200, body: { ok: true, test: true } }
  }
  if (msg.kind === 'other') return { status: 200, body: { ignored: 'not a subscription notification' } }

  const tokenHash = sha256Hex(msg.purchaseToken)
  // Idempotency: a redelivered, already-processed message is acknowledged without work.
  const { data: seen } = await db.from('google_play_notifications').select('processed_at').eq('message_id', msg.messageId).maybeSingle()
  if ((seen as { processed_at?: string | null } | null)?.processed_at) return { status: 200, body: { ok: true, duplicate: true } }
  if (!seen) {
    const { error } = await db.from('google_play_notifications').insert({
      message_id: msg.messageId, kind: msg.kind, token_hash: tokenHash,
      notification_type: msg.kind === 'subscription' ? msg.notificationType : null,
    })
    // 23505 = a parallel delivery claimed it: let that one finish.
    if (error?.code === '23505') return { status: 200, body: { ok: true, duplicate: true } }
    if (error) console.error('[google-notifications] could not record message:', error.message)
  }

  if (!(opts.configured ?? await googlePlayConfigured())) {
    console.error('[google-notifications] GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set — cannot read the purchase')
    return { status: 503, body: { error: 'google_play_not_configured' } }
  }

  const done = (outcome: string) => db.from('google_play_notifications').update({ outcome, processed_at: new Date().toISOString() }).eq('message_id', msg.messageId)
  try {
    const r = await applyGooglePurchase(db, { purchaseToken: msg.purchaseToken, fetchImpl: opts.fetchImpl })
    const label = msg.kind === 'subscription' ? msg.typeName : `VOIDED${msg.refundType ? `_${msg.refundType}` : ''}`
    await done(r.outcome)
    console.log(`[google-notifications] ${label} → ${r.outcome}${r.state.status ? ` (${r.state.status})` : ''}`)
    return { status: 200, body: { ok: true, outcome: r.outcome } }
  } catch (e) {
    if (e instanceof GooglePlayError && (e.status === 404 || e.status === 400)) {
      // Unknown / invalid token for this app: nothing to update, don't retry.
      await done(e.code)
      return { status: 200, body: { ignored: e.code } }
    }
    console.error('[google-notifications] failed:', e instanceof Error ? e.message : e)
    return { status: 500, body: { error: 'Could not process notification' } }
  }
}
