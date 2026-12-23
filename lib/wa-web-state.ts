// Connection state of WhatsApp Web (QR) numbers: the only code that changes the
// status of such a number. Server-side only.
//
//   never linked   phone_number 'pending'. Codes come and go; nobody is notified.
//   connected      a phone accepted the code.
//   offline        status 'disconnected' + offline_since: the connection dropped
//                  and the QR server is getting it back. Usually seconds: silent.
//   lost           lost_notified_at is set: still offline after OFFLINE_NOTICE_MS,
//                  logged out on the phone, or the session is gone. The owner is
//                  told once, and once more when it is back.
import { supabaseAdmin } from './supabase'
import { callWAServer, isValidInstanceId } from './wa-web'
import { attachRemovedNumber, removeNumber } from './number-removal'
import { numberLimitReached } from './wa-smart-send'
import { notifyInstanceConnected, notifyInstanceDisconnected, notifyNumberRestored } from './notifications'

export const OFFLINE_NOTICE_MS = 5 * 60 * 1000

const nowIso = () => new Date().toISOString()
const isLinked = (phone: unknown) => /\d/.test(String(phone || ''))

/** Why the phone that scanned a code was not linked. `name`: the number of this account it already is. */
export interface LinkRefusal { code: 'already_connected' | 'connected_elsewhere' | 'plan_limit'; name?: string | null }

/** What the QR server knows about one number; null when it cannot be asked. `refused`: WABEK did not accept the phone. */
export interface LiveSession { connected: boolean; status?: string; phoneNumber?: string | null; qrCode?: string | null; linked?: boolean; refused?: LinkRefusal | null }

async function liveSession(instanceId: string): Promise<LiveSession | null> {
  try {
    return await callWAServer(`/instance/${instanceId}/status`, undefined, { timeoutMs: 6000 }) as LiveSession
  } catch {
    return null
  }
}

const digitsOf = (phone: unknown) => String(phone || '').replace(/\D/g, '')

/**
 * A phone has one connection in WABEK, or each of its messages is stored and
 * answered twice. Returns why this phone cannot be linked, or the numbers of the
 * account it replaces (the same phone, offline since).
 */
async function checkNewPhone(row: { id: string; user_id: string; phone_number: string | null }, digits: string): Promise<{ refused?: LinkRefusal; replaces: string[] }> {
  const { data, error } = await supabaseAdmin().from('whatsapp_instances').select('id, user_id, status, display_name, phone_number')
    .eq('instance_type', 'wa_web').eq('phone_number', digits).neq('id', row.id).limit(20)
  if (error) throw new Error(error.message)
  const replaces: string[] = []
  let elsewhere = false
  for (const other of data || []) {
    const online = other.status === 'connected' && (await liveSession(other.id))?.connected !== false
    if (other.user_id === row.user_id) {
      if (online) return { refused: { code: 'already_connected', name: other.display_name || other.phone_number }, replaces: [] }
      replaces.push(other.id)
    } else if (online) elsewhere = true
  }
  if (elsewhere) return { refused: { code: 'connected_elsewhere' }, replaces: [] }
  // Codes do not count as numbers, so several could be open: the plan is checked when a phone is there.
  if (!isLinked(row.phone_number) && !replaces.length && await numberLimitReached(row.user_id)) return { refused: { code: 'plan_limit' }, replaces: [] }
  return { replaces }
}

/** The offline number of the same phone goes; what it had is attached to the new one by attachRemovedNumber(). */
async function replaceNumber(ownerId: string, oldId: string, newId: string): Promise<void> {
  const db = supabaseAdmin()
  const [{ data: old }, { data: members }] = await Promise.all([
    db.from('whatsapp_instances').select('is_default').eq('id', oldId).maybeSingle(),
    db.from('team_member_instances').select('member_user_id').eq('instance_id', oldId),
  ])
  if (members?.length) {
    const { error } = await db.from('team_member_instances')
      .upsert(members.map(m => ({ member_user_id: m.member_user_id, instance_id: newId })), { onConflict: 'member_user_id,instance_id', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
  }
  await removeNumber({ ownerId, instanceId: oldId })
  if (old?.is_default) await db.from('whatsapp_instances').update({ is_default: true }).eq('id', newId)
}

/** The QR server holds a working connection: save it, whichever way WABEK heard of it. Returns why it was not accepted, or null. */
export async function markWebConnected(instanceId: string, p: { phoneNumber?: string | null; displayName?: string | null } = {}): Promise<LinkRefusal | null> {
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('whatsapp_instances').select('id, user_id, phone_number').eq('id', instanceId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!row) { await dropUnknown(instanceId); return null }

  const digits = digitsOf(p.phoneNumber)
  const isNew = !!digits && digits !== digitsOf(row.phone_number)
  const { refused, replaces } = isNew ? await checkNewPhone(row, digits) : { refused: undefined, replaces: [] as string[] }
  if (refused) {
    const { error: refuseError } = await db.from('whatsapp_instances')
      .update({ status: 'disconnected', qr_code: null, link_refused: refused, updated_at: nowIso() }).eq('id', instanceId)
    if (refuseError) throw new Error(refuseError.message)
    await dropUnknown(instanceId)
    return refused
  }

  const phone = p.phoneNumber || (isLinked(row.phone_number) ? row.phone_number : 'unknown')
  const now = nowIso()
  const { error: saveError } = await db.from('whatsapp_instances').update({
    status: 'connected', qr_code: null, offline_since: null, last_seen_at: now, updated_at: now, ...(isNew ? { link_refused: null } : {}),
    // never overwrite an existing name with null/empty
    ...(p.displayName ? { display_name: p.displayName } : {}),
  }).eq('id', instanceId)
  if (saveError) throw new Error(saveError.message)

  // The event, the open dialog and the check every 5 minutes can all report the
  // same link: the update that really changes the row sends the notice.
  let firstLink = false
  if (phone !== row.phone_number) {
    let claim = db.from('whatsapp_instances').update({ phone_number: phone }).eq('id', instanceId)
    claim = row.phone_number === null ? claim.is('phone_number', null) : claim.eq('phone_number', row.phone_number)
    const { data: claimed } = await claim.select('id')
    firstLink = !!claimed?.length && !isLinked(row.phone_number)
  }
  const { data: told } = await db.from('whatsapp_instances').update({ lost_notified_at: null })
    .eq('id', instanceId).not('lost_notified_at', 'is', null).select('id')

  for (const id of replaces) await replaceNumber(row.user_id, id, instanceId)
  const back = await attachRemovedNumber(row.user_id, instanceId)
  if (back) await notifyNumberRestored(row.user_id, phone, instanceId)
  else if (firstLink || told?.length) await notifyInstanceConnected(row.user_id, phone, instanceId)
  return null
}

/** The connection of a linked number dropped and the QR server is getting it back. */
export async function markWebOffline(instanceId: string): Promise<void> {
  const now = nowIso()
  const { error } = await supabaseAdmin().from('whatsapp_instances')
    .update({ status: 'disconnected', qr_code: null, offline_since: now, updated_at: now })
    .eq('id', instanceId).eq('status', 'connected')
  if (error) throw new Error(error.message)
}

/** The session is gone (logged out on the phone, or no longer on the QR server): only a new scan helps. */
export async function markWebLost(instanceId: string): Promise<boolean> {
  const db = supabaseAdmin()
  const now = nowIso()
  const lost = { status: 'disconnected', qr_code: null, lost_notified_at: now, updated_at: now }
  const wasOnline = await db.from('whatsapp_instances').update({ ...lost, offline_since: now })
    .eq('id', instanceId).eq('status', 'connected').select('user_id, phone_number')
  if (wasOnline.error) throw new Error(wasOnline.error.message)
  let row = wasOnline.data?.[0]
  if (!row) {
    const wasOffline = await db.from('whatsapp_instances').update(lost)
      .eq('id', instanceId).not('offline_since', 'is', null).is('lost_notified_at', null).select('user_id, phone_number')
    if (wasOffline.error) throw new Error(wasOffline.error.message)
    row = wasOffline.data?.[0]
  }
  if (!row) {
    // Never linked, disconnected by the owner, or already told.
    await db.from('whatsapp_instances').update({ status: 'disconnected', qr_code: null }).eq('id', instanceId)
    return false
  }
  if (!isLinked(row.phone_number)) return false
  await notifyInstanceDisconnected(row.user_id, row.phone_number, instanceId)
  return true
}

/** A new QR code to scan. */
export async function saveWebQr(instanceId: string, qrCode: string | null): Promise<void> {
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('whatsapp_instances').select('status').eq('id', instanceId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!row) return dropUnknown(instanceId)
  const qr = { qr_code: qrCode, status: 'qr_pending', link_refused: null, updated_at: nowIso() }
  if (row.status !== 'connected') {
    await db.from('whatsapp_instances').update(qr).eq('id', instanceId).neq('status', 'connected')
    return
  }
  // The number was linked while this code was on its way, or its login is gone.
  const live = await liveSession(instanceId)
  if (live && !live.connected) {
    await db.from('whatsapp_instances').update({ ...qr, offline_since: nowIso() }).eq('id', instanceId).eq('status', 'connected')
  }
}

/** The QR server stopped making codes that nobody scanned. */
export async function expireWebQr(instanceId: string): Promise<void> {
  await supabaseAdmin().from('whatsapp_instances').update({ status: 'disconnected', qr_code: null, updated_at: nowIso() })
    .eq('id', instanceId).in('status', ['qr_pending', 'initializing', 'pending'])
}

/** The number is not in WABEK (any more): end its session. */
async function dropUnknown(instanceId: string): Promise<void> {
  try { await callWAServer(`/instance/${instanceId}`, undefined, { method: 'DELETE', timeoutMs: 6000 }) } catch { /* the next event tries again */ }
}

/**
 * Ask the QR server about one number and save a connection WABEK did not hear
 * of. null = the server cannot be asked.
 */
export async function syncWebNumber(instanceId: string): Promise<LiveSession | null> {
  const live = await liveSession(instanceId)
  const refused = live?.connected ? await markWebConnected(instanceId, live) : null
  return refused ? { connected: false, linked: false, status: 'refused', refused } : live
}

/**
 * Drops a number no phone was ever linked to, and its session. The phone may
 * have accepted the code a moment ago: the QR server is asked first, and without
 * its answer the row stays.
 */
export async function removeUnlinkedNumber(p: { ownerId: string; instanceId: string; byUserId?: string | null }): Promise<boolean> {
  if (process.env.WA_WEB_SERVER_URL) {
    const live = await syncWebNumber(p.instanceId)
    if (!live || live.connected || live.linked) return false
  }
  return !!(await removeNumber(p))
}

/** Cron: codes that nobody scanned within a day leave no empty numbers behind. */
export async function removeAbandonedLinks(budgetMs = 4_000): Promise<number> {
  const deadline = Date.now() + budgetMs
  const db = supabaseAdmin()
  const { data, error } = await db.from('whatsapp_instances').select('id, user_id')
    .eq('instance_type', 'wa_web').neq('status', 'connected').or('phone_number.eq.pending,phone_number.is.null')
    .lt('created_at', new Date(Date.now() - 86_400_000).toISOString()).order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  let removed = 0
  for (const r of data || []) {
    if (Date.now() >= deadline) break
    const { data: used, error: usedError } = await db.from('messages').select('id').eq('instance_id', r.id).limit(1)
    if (usedError) throw new Error(usedError.message)
    if (!used?.length && await removeUnlinkedNumber({ ownerId: r.user_id, instanceId: r.id })) removed++
  }
  return removed
}

export interface QrRequest { connected: boolean; linked: boolean; qrCode: string | null; phoneNumber: string | null; status: string; refused?: LinkRefusal | null }

/**
 * A code to link the number, or `connected` when it is linked already. `fresh`:
 * give up a saved login that does not connect any more. Throws when the QR
 * server cannot be reached.
 */
export async function requestWebQr(instanceId: string, userId: string, fresh = false): Promise<QrRequest> {
  if (!isValidInstanceId(instanceId)) throw new Error('Invalid instance id')
  const r = await callWAServer(`/instance/${instanceId}/qr`, { instanceId, userId, ...(fresh ? { fresh: true } : {}) }) as Partial<QrRequest>
  // Linked, only offline: the server is getting the connection back, there is nothing to scan.
  const reconnecting = !!r?.linked && !r.connected && !r.qrCode
  const refused = r?.connected ? await markWebConnected(instanceId, r) : null
  if (refused) return { connected: false, linked: false, qrCode: null, phoneNumber: null, status: 'disconnected', refused }
  if (!r?.connected && !reconnecting) await saveWebQr(instanceId, r?.qrCode || null)
  return {
    connected: !!r?.connected, linked: !!r?.linked, qrCode: r?.qrCode || null, phoneNumber: r?.phoneNumber || null,
    status: r?.connected ? 'connected' : reconnecting ? 'disconnected' : 'qr_pending',
  }
}

/** The owner disconnects the number on purpose. Throws when the QR server cannot be reached: it is still connected then. */
export async function disconnectWAWeb(instanceId: string): Promise<void> {
  if (!isValidInstanceId(instanceId)) throw new Error('Invalid instance id')
  const db = supabaseAdmin()
  const { data: before } = await db.from('whatsapp_instances').select('status, offline_since, lost_notified_at').eq('id', instanceId).maybeSingle()
  // Saved first: the logout makes the QR server report the number as logged out.
  const { error } = await db.from('whatsapp_instances')
    .update({ status: 'disconnected', qr_code: null, offline_since: null, lost_notified_at: null, updated_at: nowIso() }).eq('id', instanceId)
  if (error) throw new Error(error.message)
  if (!process.env.WA_WEB_SERVER_URL) return
  try {
    await callWAServer(`/instance/${instanceId}/disconnect`, {}, { timeoutMs: 8000 })
  } catch (e) {
    if (before) await db.from('whatsapp_instances').update(before).eq('id', instanceId)
    throw e
  }
}

/**
 * Every 5 minutes: compare WABEK with the sessions the QR server really holds.
 *   - connected there, not here (an event was lost)      → connected
 *   - connected here, no session there                   → lost, the owner is told
 *   - connected here, session without a connection there → offline
 *   - offline for OFFLINE_NOTICE_MS                      → the owner is told
 *
 * While the QR server (re)starts its sessions are still coming back, so a deploy
 * never causes a false "disconnected".
 */
export async function reconcileWAWebStatuses(): Promise<{ checked: number; connected: number; offline: number; lost: number; skipped?: string }> {
  const out = { checked: 0, connected: 0, offline: 0, lost: 0 }
  if (!process.env.WA_WEB_SERVER_URL || !process.env.WA_WEB_SERVER_SECRET) return { ...out, skipped: 'wa_web_not_configured' }
  const info = await callWAServer('/instances', undefined, { timeoutMs: 8000 }) as {
    restoreDone?: boolean; uptimeSeconds?: number
    instances?: { id: string; connected: boolean; phoneNumber?: string | null }[]
  }
  const live = new Map((info?.instances || []).map(i => [i.id, i]))
  const db = supabaseAdmin()

  const online = Array.from(live.values()).filter(i => i.connected)
  for (let i = 0; i < online.length; i += 200) {
    const { data } = await db.from('whatsapp_instances').select('id')
      .in('id', online.slice(i, i + 200).map(o => o.id)).neq('status', 'connected')
    for (const r of data || []) { await markWebConnected(r.id, live.get(r.id)); out.connected++ }
  }

  // Older builds of the server don't say whether their sessions are all loaded: don't guess.
  if (info?.restoreDone !== true) return { ...out, skipped: 'server_restoring_or_old_build' }
  if ((info.uptimeSeconds ?? 0) < 180) return { ...out, skipped: 'server_just_started' }

  for (let after = ''; ;) {
    let q = db.from('whatsapp_instances').select('id').eq('instance_type', 'wa_web').eq('status', 'connected').order('id').limit(1000)
    if (after) q = q.gt('id', after)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    for (const r of data || []) {
      out.checked++
      const session = live.get(r.id)
      if (session?.connected) continue
      if (session) { await markWebOffline(r.id); out.offline++ }
      else if (await markWebLost(r.id)) out.lost++
    }
    if (!data || data.length < 1000) break
    after = data[data.length - 1].id
  }

  const { data: offline } = await db.from('whatsapp_instances').select('id')
    .eq('instance_type', 'wa_web').neq('status', 'connected').is('lost_notified_at', null)
    .lt('offline_since', new Date(Date.now() - OFFLINE_NOTICE_MS).toISOString()).limit(500)
  for (const r of offline || []) if (await tellStillOffline(r.id)) out.lost++
  if (out.lost) console.warn(`[wa-web] reconcile: ${out.lost} QR number(s) lost their connection`)
  return out
}

async function tellStillOffline(instanceId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('whatsapp_instances').update({ lost_notified_at: nowIso() })
    .eq('id', instanceId).neq('status', 'connected').is('lost_notified_at', null).select('user_id, phone_number')
  const row = data?.[0]
  if (!row || !isLinked(row.phone_number)) return false
  await notifyInstanceDisconnected(row.user_id, row.phone_number, instanceId)
  return true
}
