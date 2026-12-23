// Saving a Cloud API number, from Meta login (Embedded Signup / OAuth redirect)
// or from the form (POST /api/whatsapp/instances). Server-only.
//
//   - the Graph phone lookup must succeed with the token (proves the token can
//     use this number) — errors are never swallowed;
//   - IDs that certainly do not belong together are refused before saving;
//   - one WABEK account per phone_number_id (`number_in_use`);
//   - the same number on the same account refreshes that row (reconnect)
//     instead of adding a duplicate;
//   - a number that is not registered with the Cloud API is registered, and
//     stays disconnected when Meta refuses that (lib/cloud-number.ts).
import { supabaseAdmin } from './supabase'
import { GRAPH_BASE_URL, getPhoneNumberInfo, type PhoneNumberInfo } from './whatsapp'
import { checkInstanceCreateAllowed } from './wa-smart-send'
import { CLOUD_PROBLEMS, activateCloudNumber, checkWebhook, isWrongAccount, lookupProblem, problemText, wabaProblem, type CloudProblem, type CloudProblemCode } from './cloud-number'
import { grantNewNumber, memberMayUseInstance } from './inbox-access'
import { attachRemovedNumber } from './number-removal'
import { notifyNumberRestored } from './notifications'
import { isUnregistered } from './number-state'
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

/**
 * May this account open Meta sign-in? Also at the plan limit when it has a
 * Cloud API number: that is how its token is renewed. saveMetaInstance()
 * refuses a number that would be one too many.
 */
export async function checkMetaSignupAllowed(userId: string): Promise<{ allowed: boolean; error?: string }> {
  const limit = await checkInstanceCreateAllowed(userId)
  if (limit.allowed) return limit
  const { data } = await supabaseAdmin().from('whatsapp_instances').select('id').eq('user_id', userId).not('phone_number_id', 'is', null).limit(1)
  return data?.length ? { allowed: true } : limit
}

export type SaveMetaInstanceResult =
  | {
    ok: true; instanceId: string; reconnected: boolean; webhookSubscribed: boolean
    instance: Record<string, any>
    /** Why customers' messages cannot arrive / why the number is not registered; null when all is well. */
    webhook: CloudProblem | null
    registration: CloudProblem | null
  }
  | {
    ok: false; status: number; error: string
    code: 'missing_phone' | 'meta_lookup_failed' | 'number_in_use' | 'number_not_yours' | 'PLAN_LIMIT' | 'save_failed' | CloudProblemCode
    /** meta_lookup_failed: what Meta said. */
    problem?: CloudProblem
  }

const refused = (code: CloudProblemCode): SaveMetaInstanceResult => ({ ok: false, status: 400, code, error: CLOUD_PROBLEMS[code] })
const inUse: SaveMetaInstanceResult = {
  ok: false, status: 409, code: 'number_in_use',
  error: 'This WhatsApp number (Phone Number ID) is already connected to another WABEK account. Remove it from that account first, or contact support.',
}

/**
 * Resolve (phone_number_id from the WABA when only the WABA is known), verify
 * with Graph, then insert or refresh the account's row. Never trusts ids the
 * browser sent without the Graph lookup succeeding with this token.
 */
export async function saveMetaInstance(p: {
  userId: string
  /** The team member who connects it, or nothing for the owner. */
  actualUserId?: string
  token: string
  phoneNumberId?: string
  wabaId?: string
  /** Typed by hand: the IDs may be mixed up. */
  typed?: boolean
  phoneNumber?: string
  displayName?: string
}): Promise<SaveMetaInstanceResult> {
  const db = supabaseAdmin()
  let phoneNumberId = isGraphId(p.phoneNumberId) ? p.phoneNumberId : ''
  let wabaId = isGraphId(p.wabaId) ? p.wabaId : ''
  if (phoneNumberId && phoneNumberId === wabaId) return refused('same_ids')

  // No WABA from the client: the token's own grants (Embedded Signup).
  const granted = wabaId ? [] : (await inspectMetaUserToken(p.token))?.wabaIds || []

  if (!phoneNumberId) {
    wabaId = wabaId || granted[0] || ''
    if (!wabaId) return { ok: false, status: 400, code: 'missing_phone', error: 'Meta did not return a WhatsApp number. Please finish the signup steps and try again.' }
    const r = await graphGet(`/${wabaId}/phone_numbers?fields=id`, p.token)
    const ids = ((r.ok && Array.isArray(r.data?.data) ? r.data.data : []) as { id?: unknown }[]).map(n => String(n?.id || '')).filter(isGraphId)
    if (!ids.length) return { ok: false, status: 400, code: 'missing_phone', error: 'No WhatsApp number was found in this WhatsApp Business account.' }
    // Signing in again renews the number the account already has.
    const { data: own } = await db.from('whatsapp_instances').select('phone_number_id').eq('user_id', p.userId).in('phone_number_id', ids).limit(1)
    phoneNumberId = String(own?.[0]?.phone_number_id || ids[0])
  }

  let info: PhoneNumberInfo
  try {
    info = await getPhoneNumberInfo(phoneNumberId, p.token)
  } catch (e) {
    const problem = lookupProblem(e)
    console.error('[meta-instance] phone lookup failed:', problem.message)
    return { ok: false, status: 400, code: 'meta_lookup_failed', error: 'Meta did not confirm access to this WhatsApp number. Please try again.', problem }
  }

  if (wabaId && p.typed) {
    const wrong = await wabaProblem(phoneNumberId, wabaId, p.token)
    if (isWrongAccount(wrong)) return refused(wrong.code)
  }
  for (const id of wabaId ? [] : granted) {
    if (isWrongAccount(await wabaProblem(phoneNumberId, id, p.token))) continue
    wabaId = id
    break
  }

  const { data: sameNumber, error: findErr } = await db.from('whatsapp_instances')
    .select('id, user_id, created_at, display_name, waba_id')
    .eq('phone_number_id', phoneNumberId)
    .order('created_at', { ascending: false })
    .limit(10)
  if (findErr) return { ok: false, status: 500, code: 'save_failed', error: 'Failed to save the WhatsApp number' }
  if (sameNumber?.some(r => r.user_id !== p.userId)) return inUse
  const ownRow = sameNumber?.find(r => r.user_id === p.userId) || null
  if (ownRow && !(await memberMayUseInstance(db, p, ownRow.id))) {
    return { ok: false, status: 403, code: 'number_not_yours', error: 'This number is already connected in this account, but you have no access to it. Ask the account owner to give you access.' }
  }
  if (!ownRow) {
    const limit = await checkInstanceCreateAllowed(p.userId)
    if (!limit.allowed) return { ok: false, status: 403, code: 'PLAN_LIMIT', error: limit.error || 'Plan limit reached' }
  }

  const now = new Date().toISOString()
  const phoneNumber = info.display_phone_number || p.phoneNumber || ''
  const unregistered = isUnregistered(info.status)
  const fields = {
    display_name: (p.displayName || ownRow?.display_name || info.verified_name || phoneNumber || 'WhatsApp Business').slice(0, 100),
    phone_number: phoneNumber,
    phone_number_id: phoneNumberId,
    waba_id: wabaId || ownRow?.waba_id || null,
    access_token: p.token,
    instance_type: 'cloud_api',
    status: unregistered ? 'disconnected' : 'connected',
    webhook_url: `${process.env.NEXT_PUBLIC_APP_URL}/api/whatsapp/webhook`,
    meta_status: info.status || null,
    meta_checked_at: now,
    lost_notified_at: null,
    ...(unregistered ? {} : { registration_error: null }),
  }
  const { data: saved, error } = ownRow
    ? await db.from('whatsapp_instances').update({ ...fields, updated_at: now })
      .eq('id', ownRow.id).eq('user_id', p.userId).select('*').single()
    : await db.from('whatsapp_instances').insert({ id: uuidv4(), user_id: p.userId, ...fields }).select('*').single()
  if (error || !saved) {
    // Unique guard (migration 042): another account claimed it at the same moment.
    if (error?.code === '23505') return inUse
    console.error('[meta-instance] save failed:', error?.message)
    return { ok: false, status: 500, code: 'save_failed', error: 'Failed to save the WhatsApp number' }
  }

  if (!ownRow) await grantNewNumber(db, p, saved.id)

  // The number is saved: what follows is kept on its row and shown on its card.
  const step = async (name: string, run: () => Promise<CloudProblem | null>): Promise<CloudProblem | null> => {
    try {
      return await run()
    } catch (e) {
      console.error(`[meta-instance] ${name} of ${saved.id} failed:`, (e as Error)?.message)
      return { code: 'other' }
    }
  }
  const [webhook, registration] = await Promise.all([
    step('webhook subscription', () => checkWebhook(saved, { subscribe: true })),
    unregistered ? step('registration', () => activateCloudNumber(saved)) : null,
  ])
  if (await attachRemovedNumber(p.userId, saved.id)) await notifyNumberRestored(p.userId, phoneNumber, saved.id)

  const { data: instance } = await db.from('whatsapp_instances').select('*').eq('id', saved.id).maybeSingle()
  return {
    ok: true, instanceId: saved.id as string, reconnected: !!ownRow, webhookSubscribed: !webhook,
    instance: instance || saved, webhook, registration,
  }
}

/** One English line about what is still missing, for clients without texts for the codes. */
export const missingStep = (r: { webhook: CloudProblem | null; registration: CloudProblem | null }) => {
  const p = r.registration || r.webhook
  return p ? problemText(p) : undefined
}
