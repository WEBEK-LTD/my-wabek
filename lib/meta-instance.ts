// Saving a Cloud API number that came from Meta login (Embedded Signup /
// OAuth redirect). Server-only.
//
// Same rules as POST /api/whatsapp/instances (manual connect):
//   - the Graph phone lookup must succeed with the token (proves the token can
//     use this number) — errors are never swallowed;
//   - one WABEK account per phone_number_id (`number_in_use`);
//   - the same number on the same account refreshes that row (reconnect)
//     instead of adding a duplicate.
import { supabaseAdmin } from './supabase'
import { GRAPH_BASE_URL, GRAPH_SUBSCRIBE_BASE_URL } from './whatsapp'
import { checkInstanceCreateAllowed } from './wa-smart-send'
import { v4 as uuidv4 } from 'uuid'
import { platformKeys } from './platform-keys'

export const isGraphId = (v: unknown): v is string => typeof v === 'string' && /^\d{1,30}$/.test(v)

async function graphGet(path: string, token: string): Promise<{ ok: boolean; data: any }> {
  try {
    const r = await fetch(`${GRAPH_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })
    const data = await r.json().catch(() => ({}))
    return { ok: r.ok && !data?.error, data }
  } catch {
    return { ok: false, data: null }
  }
}

/**
 * debug_token with the app token: the user token must belong to OUR app.
 * Returns the WABA ids the token was granted (Embedded Signup puts them in
 * granular_scopes), or null when the token is not valid for META_APP_ID.
 */
export async function inspectMetaUserToken(token: string): Promise<{ wabaIds: string[] } | null> {
  const { META_APP_ID: appId, META_APP_SECRET: appSecret } = await platformKeys(['META_APP_ID', 'META_APP_SECRET'] as const)
  if (!appId || !appSecret) return null
  try {
    const r = await fetch(`${GRAPH_BASE_URL}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`, { signal: AbortSignal.timeout(8000) })
    const j = await r.json().catch(() => ({}))
    const d = j?.data
    if (!d?.is_valid || String(d.app_id) !== String(appId)) return null
    const wabaIds = new Set<string>()
    for (const s of (Array.isArray(d.granular_scopes) ? d.granular_scopes : [])) {
      if (s?.scope === 'whatsapp_business_management' || s?.scope === 'whatsapp_business_messaging') {
        for (const id of (Array.isArray(s.target_ids) ? s.target_ids : [])) if (isGraphId(String(id))) wabaIds.add(String(id))
      }
    }
    return { wabaIds: Array.from(wabaIds) }
  } catch {
    return null
  }
}

export type SaveMetaInstanceResult =
  | { ok: true; instanceId: string; reconnected: boolean; webhookSubscribed: boolean }
  | { ok: false; status: number; code: 'missing_phone' | 'meta_lookup_failed' | 'number_in_use' | 'PLAN_LIMIT' | 'save_failed'; error: string }

/**
 * Resolve (phone_number_id from the WABA when only the WABA is known), verify
 * with Graph, then insert or refresh the account's row. Never trusts ids the
 * browser sent without the Graph lookup succeeding with this token.
 */
export async function saveMetaInstance(p: {
  userId: string
  token: string
  phoneNumberId?: string
  wabaId?: string
  displayName?: string
}): Promise<SaveMetaInstanceResult> {
  let phoneNumberId = isGraphId(p.phoneNumberId) ? p.phoneNumberId : ''
  let wabaId = isGraphId(p.wabaId) ? p.wabaId : ''

  // No WABA from the client: the token's own grants (Embedded Signup).
  if (!wabaId) {
    const info = await inspectMetaUserToken(p.token)
    if (info?.wabaIds.length) wabaId = info.wabaIds[0]
  }

  let phoneNumber = ''
  let verifiedName = ''
  if (phoneNumberId) {
    const r = await graphGet(`/${phoneNumberId}?fields=id,display_phone_number,verified_name`, p.token)
    if (!r.ok || String(r.data?.id || '') !== phoneNumberId) {
      return { ok: false, status: 400, code: 'meta_lookup_failed', error: 'Meta did not confirm access to this WhatsApp number. Please try again.' }
    }
    phoneNumber = r.data.display_phone_number || ''
    verifiedName = r.data.verified_name || ''
  } else if (wabaId) {
    const r = await graphGet(`/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`, p.token)
    const first = r.ok ? r.data?.data?.[0] : null
    if (!first?.id || !isGraphId(String(first.id))) {
      return { ok: false, status: 400, code: 'missing_phone', error: 'No WhatsApp number was found in this WhatsApp Business account.' }
    }
    phoneNumberId = String(first.id)
    phoneNumber = first.display_phone_number || ''
    verifiedName = first.verified_name || ''
  } else {
    return { ok: false, status: 400, code: 'missing_phone', error: 'Meta did not return a WhatsApp number. Please finish the signup steps and try again.' }
  }

  const db = supabaseAdmin()
  const { data: sameNumber, error: findErr } = await db.from('whatsapp_instances')
    .select('id, user_id, created_at')
    .eq('phone_number_id', phoneNumberId)
    .order('created_at', { ascending: false })
    .limit(10)
  if (findErr) return { ok: false, status: 500, code: 'save_failed', error: 'Failed to save the WhatsApp number' }
  if (sameNumber?.some(r => r.user_id !== p.userId)) {
    return { ok: false, status: 409, code: 'number_in_use', error: 'This WhatsApp number is already connected to another WABEK account.' }
  }
  const ownRow = sameNumber?.find(r => r.user_id === p.userId) || null
  if (!ownRow) {
    const limit = await checkInstanceCreateAllowed(p.userId)
    if (!limit.allowed) return { ok: false, status: 403, code: 'PLAN_LIMIT', error: limit.error || 'Plan limit reached' }
  }

  const fields = {
    display_name: (verifiedName || p.displayName || phoneNumber || 'WhatsApp Business').slice(0, 100),
    phone_number: phoneNumber,
    phone_number_id: phoneNumberId,
    waba_id: wabaId || null,
    access_token: p.token,
    instance_type: 'cloud_api',
    status: 'connected',
    webhook_url: `${process.env.NEXT_PUBLIC_APP_URL}/api/whatsapp/webhook`,
  }
  const { data: saved, error } = ownRow
    ? await db.from('whatsapp_instances').update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', ownRow.id).eq('user_id', p.userId).select('id').single()
    : await db.from('whatsapp_instances').insert({ id: uuidv4(), user_id: p.userId, ...fields }).select('id').single()
  if (error || !saved) {
    // Unique guard (migration 042): another account claimed it at the same moment.
    if (error?.code === '23505') return { ok: false, status: 409, code: 'number_in_use', error: 'This WhatsApp number is already connected to another WABEK account.' }
    console.error('[meta-instance] save failed:', error?.message)
    return { ok: false, status: 500, code: 'save_failed', error: 'Failed to save the WhatsApp number' }
  }

  // Subscribe our app to the WABA's webhooks (Embedded Signup does not).
  let webhookSubscribed = false
  if (wabaId) {
    try {
      const r = await fetch(`${GRAPH_SUBSCRIBE_BASE_URL}/${wabaId}/subscribed_apps`, {
        method: 'POST', headers: { Authorization: `Bearer ${p.token}` }, signal: AbortSignal.timeout(8000),
      })
      const d = await r.json().catch(() => ({}))
      webhookSubscribed = !!d?.success
      if (!webhookSubscribed) console.error('[meta-instance] subscribed_apps:', d?.error?.message || r.status)
    } catch (e) {
      console.error('[meta-instance] subscribed_apps failed:', e instanceof Error ? e.message : e)
    }
  }

  return { ok: true, instanceId: saved.id as string, reconnected: !!ownRow, webhookSubscribed }
}
