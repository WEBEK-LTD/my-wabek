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
import { attachRemovedNumber } from './number-removal'
import { notifyInstanceConnected, notifyInstanceDisconnected, notifyNumberRestored } from './notifications'

export const OFFLINE_NOTICE_MS = 5 * 60 * 1000

const nowIso = () => new Date().toISOString()
const isLinked = (phone: unknown) => /\d/.test(String(phone || ''))

/** What the QR server knows about one number; null when it cannot be asked. */
export interface LiveSession { connected: boolean; status?: string; phoneNumber?: string | null; qrCode?: string | null; linked?: boolean }

async function liveSession(instanceId: string): Promise<LiveSession | null> {
  try {
    return await callWAServer(`/instance/${instanceId}/status`, undefined, { timeoutMs: 6000 }) as LiveSession
  } catch {
    return null
  }
}

/** The QR server holds a working connection: save it, whichever way WABEK heard of it. */
export async function markWebConnected(instanceId: string, p: { phoneNumber?: string | null; displayName?: string | null } = {}): Promise<void> {
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('whatsapp_instances').select('id, user_id, phone_number').eq('id', instanceId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!row) return dropUnknown(instanceId)

  const phone = p.phoneNumber || (isLinked(row.phone_number) ? row.phone_number : 'unknown')
  const now = nowIso()
  const { error: saveError } = await db.from('whatsapp_instances').update({
    status: 'connected', qr_code: null, offline_since: null, last_seen_at: now, updated_at: now,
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

  const back = await attachRemovedNumber(row.user_id, instanceId)
  if (back) await notifyNumberRestored(row.user_id, phone, instanceId)
  else if (firstLink || told?.length) await notifyInstanceConnected(row.user_id, phone, instanceId)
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
  const qr = { qr_code: qrCode, status: 'qr_pending', updated_at: nowIso() }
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
  if (live?.connected) await markWebConnected(instanceId, live)
  return live
}

export interface QrRequest { connected: boolean; linked: boolean; qrCode: string | null; phoneNumber: string | null; status: string }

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
  if (r?.connected) await markWebConnected(instanceId, r)
  else if (!reconnecting) await saveWebQr(instanceId, r?.qrCode || null)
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
