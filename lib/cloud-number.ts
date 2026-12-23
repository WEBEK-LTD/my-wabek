// Cloud API numbers: what Meta says about a number, kept on its row (migration
// 413), and the two steps without which a number with a valid token is useless:
//   registration   POST /{phone-number-id}/register   it can neither send nor receive before
//   subscription   POST /{waba-id}/subscribed_apps    no message of a customer arrives before
// Server-side only.
import { randomInt } from 'crypto'
import { supabaseAdmin } from './supabase'
import { GRAPH_BASE_URL, GRAPH_SUBSCRIBE_BASE_URL, getPhoneNumberInfo, metaErrorText } from './whatsapp'
import { platformKey } from './platform-keys'
import { decryptSecret, encryptSecret } from './secret-box'
import { hitRateLimit } from './middleware'
import { notifyInstanceConnected, notifyNumberNotActive } from './notifications'
import { isUnregistered, numberState } from './number-state'

type Row = Record<string, any>

/** English text per problem, for API answers and older apps: the dashboard has its own texts for the codes. */
export const CLOUD_PROBLEMS = {
  // The two IDs
  same_ids: 'This is the Phone Number ID. The WhatsApp Business Account ID is the other number on the same Meta page.',
  wrong_phone_id: 'This is not a Phone Number ID. The Phone Number ID and the WhatsApp Business Account ID are two different numbers on the same Meta page.',
  phone_not_found: 'Meta cannot find this Phone Number ID with your access token. Check the ID, or give the system user of the token access to this WhatsApp account.',
  wrong_waba: 'This is not a WhatsApp Business Account ID. Copy the WhatsApp Business Account ID from the Meta page that shows the Phone Number ID.',
  number_not_in_waba: 'This number does not belong to that WhatsApp Business Account. Copy both IDs from the same Meta page.',
  waba_not_found: 'Meta cannot find this WhatsApp Business Account with your access token. Check the ID, or give the system user of the token access to this account.',
  // The token
  token: 'Meta does not accept the access token: it expired or was removed. Create a new one and connect the number again with it.',
  no_permission: 'The access token has no permission for this WhatsApp account. In Meta Business Settings > System users, assign this WhatsApp account with full control, create a token with whatsapp_business_management and whatsapp_business_messaging, and connect the number again with it.',
  // Receiving
  no_waba: 'No WhatsApp Business Account ID: incoming messages cannot arrive. Connect the number again with this ID.',
  not_subscribed: 'WABEK is not subscribed to this WhatsApp Business Account. Use "Fix webhook subscription".',
  // Registering
  pin_mismatch: 'This number already has a two-step verification PIN. Enter that PIN to activate the number.',
  pin_locked: 'Too many wrong PINs. Wait some hours, or set a new PIN in WhatsApp Manager.',
  not_verified: 'Meta has not verified this number. Verify it by SMS or call in WhatsApp Manager, then activate it here.',
  try_later: 'Meta cannot register the number right now. Try again in a few minutes.',
  rate_limited: 'Meta allows only a few registrations of a number within 72 hours. Try again later.',
  other: 'Meta refused the request.',
} as const

export type CloudProblemCode = keyof typeof CLOUD_PROBLEMS
export interface CloudProblem {
  code: CloudProblemCode
  /** Meta's own words. */
  message?: string
  /** First seen (ISO). */
  at?: string
}

export const problemText = (p: CloudProblem) => (p.code === 'other' && p.message ? `Meta refused the request: ${p.message}` : CLOUD_PROBLEMS[p.code])

const nowIso = () => new Date().toISOString()

/** `status` 0: Meta gave no answer. */
interface Refusal { status: number; code: number; raw: string; message: string }

async function graph(url: string, token: string, init: { method?: 'POST'; body?: Record<string, unknown>; timeoutMs?: number } = {}): Promise<{ data: any; refusal: Refusal | null }> {
  try {
    const r = await fetch(url, {
      method: init.method || 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 6000),
    })
    const data = await r.json().catch(() => ({})) as any
    if (r.ok && !data?.error) return { data, refusal: null }
    const raw = String(data?.error?.message || `HTTP ${r.status}`)
    return { data: null, refusal: { status: r.status, code: Number(data?.error?.code) || 0, raw, message: String(data?.error?.error_user_msg || raw).slice(0, 300) } }
  } catch {
    return { data: null, refusal: { status: 0, code: 0, raw: '', message: 'Meta did not answer' } }
  }
}

const isTokenError = (r: { status?: number; code: number }) => r.code === 190 || r.code === 102 || r.status === 401
const isPermissionError = (code: number) => code === 200 || code === 10 || code === 3
/** The ID is of another kind of object, e.g. a Phone Number ID in place of an account ID. */
const isWrongObject = (code: number, raw: string) => code === 100 && /nonexisting field/i.test(raw)
/** Meta says the same for an ID that does not exist and for one the token may not see. */
const isUnknownObject = (code: number, raw: string) => (code === 100 || code === 803) && /do(es)? not exist/i.test(raw)

/** Why a token cannot work with a WhatsApp Business Account; null when Meta's answer says nothing lasting (busy, no answer). */
function accountProblem(r: Refusal): CloudProblem | null {
  const code: CloudProblemCode | null = isTokenError(r) ? 'token'
    : isPermissionError(r.code) ? 'no_permission'
      : isWrongObject(r.code, r.raw) ? 'wrong_waba'
        : isUnknownObject(r.code, r.raw) ? 'waba_not_found' : null
  return code && { code, message: r.message }
}

/** Why getPhoneNumberInfo() failed. */
export function lookupProblem(err: unknown): CloudProblem {
  const res = (err as { response?: { status?: number; data?: { error?: { code?: number; message?: string } } } })?.response
  const code = Number(res?.data?.error?.code) || 0
  const raw = String(res?.data?.error?.message || '')
  return {
    code: isTokenError({ status: res?.status, code }) ? 'token'
      : isPermissionError(code) ? 'no_permission'
        : isWrongObject(code, raw) ? 'wrong_phone_id'
          : isUnknownObject(code, raw) ? 'phone_not_found' : 'other',
    message: metaErrorText(err),
  }
}

/** Is the number in this WhatsApp Business Account? null = yes, undefined = Meta gave no clear answer. */
export async function wabaProblem(phoneNumberId: string, wabaId: string, token: string): Promise<CloudProblem | null | undefined> {
  let after = ''
  for (let page = 0; page < 10; page++) {
    const { data, refusal } = await graph(`${GRAPH_BASE_URL}/${wabaId}/phone_numbers?fields=id&limit=100${after && `&after=${encodeURIComponent(after)}`}`, token)
    if (refusal) return accountProblem(refusal) ?? undefined
    if (!Array.isArray(data?.data)) return undefined
    if (data.data.some((n: Row) => String(n.id) === phoneNumberId)) return null
    after = data.paging?.next ? String(data.paging.cursors?.after || '') : ''
    if (!after) return { code: 'number_not_in_waba' }
  }
  return undefined
}

/** These say for certain that the account ID is wrong; a missing permission does not. */
export const isWrongAccount = (p: CloudProblem | null | undefined): p is CloudProblem & { code: 'wrong_waba' | 'number_not_in_waba' } => p?.code === 'wrong_waba' || p?.code === 'number_not_in_waba'

/** null = customers' messages reach WABEK, undefined = Meta gave no clear answer. */
async function webhookProblem(inst: Row, subscribe: boolean): Promise<CloudProblem | null | undefined> {
  const wabaId = String(inst.waba_id || ''), token = String(inst.access_token || '')
  if (!/^\d{1,30}$/.test(wabaId)) return { code: 'no_waba' }
  const wrong = await wabaProblem(String(inst.phone_number_id), wabaId, token)
  if (isWrongAccount(wrong)) return wrong

  const url = `${GRAPH_SUBSCRIBE_BASE_URL}/${wabaId}/subscribed_apps`
  let refused: CloudProblem | undefined
  if (subscribe) {
    const r = await graph(url, token, { method: 'POST' })
    if (r.data?.success) return null
    refused = (r.refusal && accountProblem(r.refusal)) || { code: 'other', message: r.refusal?.message || 'Meta did not confirm the subscription' }
  }
  const list = await graph(url, token)
  if (list.refusal) return refused ?? accountProblem(list.refusal) ?? undefined
  const apps = (Array.isArray(list.data?.data) ? list.data.data : []).map((a: Row) => String(a?.whatsapp_business_api_data?.id || '')).filter(Boolean)
  if (apps.length) {
    if (apps.includes(await platformKey('META_APP_ID'))) return null
    // A token of the customer's own Meta app: that app sends the messages to WABEK.
    const own = await graph(`${GRAPH_BASE_URL}/app?fields=id`, token)
    if (own.refusal) return refused
    if (apps.includes(String(own.data?.id))) return null
  }
  return refused ?? { code: 'not_subscribed' }
}

/** Messages of customers that did arrive say more than anything Meta answers about the account. */
async function messagesArrive(inst: Row, p: CloudProblem): Promise<boolean> {
  const certain = isWrongAccount(p) || p.code === 'not_subscribed'
  const since = inst.webhook_error?.at || (certain ? new Date(Date.now() - 7 * 86400_000).toISOString() : inst.created_at)
  const { data } = await supabaseAdmin().from('messages').select('id')
    .eq('user_id', inst.user_id).eq('instance_id', inst.id).eq('direction', 'inbound').not('wa_message_id', 'is', null)
    .gt('created_at', since).limit(1)
  return !!data?.length
}

/**
 * Checks whether customers' messages can arrive and keeps the reason on the
 * number while they cannot. `subscribe` first subscribes WABEK to the account:
 * when the number is connected and when the owner asks for it.
 */
export async function checkWebhook(inst: Row, opts: { subscribe?: boolean } = {}): Promise<CloudProblem | null> {
  let problem = await webhookProblem(inst, !!opts.subscribe)
  if (problem === undefined) return inst.webhook_error || null
  if (problem && await messagesArrive(inst, problem)) problem = null
  if (problem) problem = { ...problem, at: inst.webhook_error?.at || nowIso() }
  const { error } = await supabaseAdmin().from('whatsapp_instances').update({ webhook_error: problem }).eq('id', inst.id)
  if (error) throw new Error(error.message)
  return problem
}

const REGISTER_REFUSALS: Record<number, CloudProblemCode> = {
  133005: 'pin_mismatch', 133006: 'not_verified', 133008: 'pin_locked', 133009: 'pin_locked', 133016: 'rate_limited',
  1: 'try_later', 2: 'try_later', 4: 'try_later', 80007: 'try_later', 133004: 'try_later', 133015: 'try_later',
}

function registerProblem(r: Refusal | null): CloudProblem {
  if (!r) return { code: 'other' }
  const code = REGISTER_REFUSALS[r.code] || (!r.status ? 'try_later' : isTokenError(r) ? 'token'
    : isPermissionError(r.code) || isUnknownObject(r.code, r.raw) ? 'no_permission' : 'other')
  return { code, message: r.message }
}

const pinAad = (instanceId: string) => `whatsapp_instances:${instanceId}:register_pin`
/** The two-step PIN the number was registered with, for its owner only. */
export const readRegisterPin = (inst: Row) => decryptSecret(inst.register_pin, pinAad(String(inst.id)))

/**
 * Registers the number with the Cloud API, unless Meta has it connected
 * already. null = it is registered, else what the owner has to do. A number has
 * one two-step PIN: the owner's (`ownPin`), or one made up here when it has none.
 */
export async function activateCloudNumber(inst: Row, ownPin?: string | null): Promise<CloudProblem | null> {
  const phoneId = String(inst.phone_number_id || ''), token = String(inst.access_token || '')
  const save = async (patch: Row) => {
    const { error } = await supabaseAdmin().from('whatsapp_instances').update({ ...patch, updated_at: nowIso() }).eq('id', inst.id)
    if (error) throw new Error(error.message)
  }
  let status: string | undefined
  const refuse = async (p: CloudProblem, patch: Row = {}) => {
    const problem = { ...p, at: nowIso() }
    await save({ ...(status ? { meta_status: status } : {}), ...patch, registration_error: problem })
    return problem
  }
  const active = (metaStatus: string | undefined) => save({
    status: 'connected', meta_status: metaStatus || null, meta_checked_at: nowIso(), registration_error: null, lost_notified_at: null,
  })

  try {
    status = (await getPhoneNumberInfo(phoneId, token)).status
  } catch (e) {
    return refuse(lookupProblem(e))
  }
  if (!isUnregistered(status)) { await active(status); return null }

  const kept = readRegisterPin(inst)
  // Registered a moment ago and not confirmed yet: another request changes nothing.
  if (numberState({ ...inst, status: inst.status, has_register_pin: !!kept, meta_status: status }) === 'activating' && Date.parse(inst.meta_checked_at) > Date.now() - 10 * 60_000) return null
  // Only the owner knows the PIN of this number, and Meta counts wrong ones.
  if (!ownPin && !kept && inst.registration_error?.code === 'pin_mismatch') return inst.registration_error
  // Meta locks a number for 72 hours after 10 requests.
  if (!(await hitRateLimit(`wa-register:${phoneId}`, 8, 72 * 3600))) return refuse({ code: 'rate_limited' })

  const pin = ownPin || kept || String(randomInt(0, 1_000_000)).padStart(6, '0')
  // Saved before the request: Meta asks for the PIN when the number moves, and its answer can get lost.
  if (pin !== kept) await save({ register_pin: encryptSecret(pin, pinAad(String(inst.id))) })
  const r = await graph(`${GRAPH_BASE_URL}/${phoneId}/register`, token, { method: 'POST', body: { messaging_product: 'whatsapp', pin }, timeoutMs: 12_000 })
  const after = await getPhoneNumberInfo(phoneId, token).catch(() => null)
  if (r.data?.success || (after?.status && !isUnregistered(after.status))) {
    await active(after?.status || status)
    return null
  }
  console.error(`[cloud-number] ${inst.id} not registered: ${r.refusal?.code || ''} ${r.refusal?.message || 'no confirmation'}`)
  const problem = registerProblem(r.refusal)
  // Without an answer the PIN may have been set; a refused one is not the PIN of this number.
  if (!r.refusal?.status || (pin === kept && problem.code !== 'pin_mismatch')) return refuse(problem)
  return refuse(problem, { register_pin: pin === kept ? null : inst.register_pin || null })
}

/** Meta reports the number as disconnected: it can neither send nor receive. The owner is told once. */
export async function markCloudNotActive(inst: Row, metaStatus: string): Promise<boolean> {
  // Connected or registered a moment ago: Meta's status can lag behind.
  if (inst.meta_checked_at && Date.parse(inst.meta_checked_at) > Date.now() - 10 * 60_000) return false
  const now = nowIso()
  const { data, error } = await supabaseAdmin().from('whatsapp_instances')
    .update({ status: 'disconnected', meta_status: metaStatus, lost_notified_at: now, updated_at: now })
    .eq('id', inst.id).eq('status', 'connected').select('user_id, phone_number, display_name')
  if (error) throw new Error(error.message)
  const row = data?.[0]
  if (!row) return false
  console.warn(`[cloud-number] ${inst.id} is ${metaStatus} at Meta: marked disconnected`)
  await notifyNumberNotActive(row.user_id, String(row.phone_number || row.display_name || ''), inst.id)
  return true
}

/**
 * The regular check of one number. Only reads at Meta: registering and
 * subscribing are steps of the owner. Throws when Meta refuses the token.
 */
export async function checkCloudNumber(inst: Row): Promise<void> {
  const save = async (patch: Row) => {
    const { error } = await supabaseAdmin().from('whatsapp_instances').update({ ...patch, meta_checked_at: nowIso() }).eq('id', inst.id)
    if (error) throw new Error(error.message)
  }
  let status: string | undefined
  try {
    status = (await getPhoneNumberInfo(String(inst.phone_number_id), String(inst.access_token))).status
  } catch (e) {
    await save({})
    throw e
  }
  if (status === 'DISCONNECTED') await markCloudNotActive(inst, status)
  // Registered in the meantime, here or at Meta.
  const back = inst.status === 'disconnected' && isUnregistered(inst.meta_status) && !!status && !isUnregistered(status)
  await save({ meta_status: status || null, ...(back ? { status: 'connected', registration_error: null, lost_notified_at: null } : {}) })
  if (back && inst.lost_notified_at) await notifyInstanceConnected(inst.user_id, String(inst.phone_number || inst.display_name || ''), inst.id)
  await checkWebhook(inst)
}
