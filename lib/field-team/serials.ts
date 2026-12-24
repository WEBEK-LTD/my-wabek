// Warranty QR labels (roadmap #118) — server side. Registration stays in
// lib/crm-support (warranties, /warranty/<slug>); this file adds printed
// serial batches, serial validation on registration and scan analytics.
import { randomInt } from 'crypto'
import type { IncomingHttpHeaders } from 'http'
import { supabaseAdmin } from '@/lib/supabase'
import { hashClickIp } from '@/lib/link-safety'
import { appBaseUrl } from '@/lib/email'
import { makeSerials, normalizeSerial, serialUrl } from './core/serials'
import { addDays } from '@/lib/crm-support/warranty-dates'
import { totalPastEnd } from '@/lib/contacts-query'
import { accountTz } from '@/lib/reports/server'
import { dayKeyInTz, dayStartInTz } from '@/lib/tz-dates'
import { check, type DB } from './server'

export interface BatchRow { id: string; user_id: string; page_id: string; name: string; prefix: string; quantity: number; label_layout: string; notes: string | null; created_at: string }

/** Create a batch and its serials (chunks of 500, collisions retried). */
export async function createBatch(db: DB, p: { ownerId: string; pageId: string; name: string; prefix: string; quantity: number; layout: string; notes: string | null; actorId: string }): Promise<BatchRow> {
  const batch = check(await db.from('warranty_serial_batches').insert({
    user_id: p.ownerId, page_id: p.pageId, name: p.name, prefix: p.prefix, quantity: p.quantity, label_layout: p.layout, notes: p.notes, created_by: p.actorId,
  }).select('*').single()) as BatchRow
  const rand = () => randomInt(0, 2 ** 31) / 2 ** 31
  let seq = 0
  let left = p.quantity
  let guard = 0
  while (left > 0 && guard++ < 50) {
    const n = Math.min(500, left)
    const serials = makeSerials(p.prefix, n, rand)
    const rows = serials.map(s => ({ user_id: p.ownerId, batch_id: batch.id, page_id: p.pageId, serial: s, seq: ++seq }))
    const r = await db.from('warranty_serials').upsert(rows, { onConflict: 'user_id,serial', ignoreDuplicates: true }).select('id')
    if (r.error) { await db.from('warranty_serial_batches').delete().eq('id', batch.id); check(r as { data: unknown; error: unknown }) }
    const inserted = r.data?.length ?? n
    seq -= n - inserted
    left -= inserted
  }
  return batch
}

export async function batchSerials(db: DB, ownerId: string, batchId: string): Promise<{ serial: string; status: string; scans: number; registered_at: string | null }[]> {
  const out: { serial: string; status: string; scans: number; registered_at: string | null }[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('warranty_serials').select('serial, status, scans, registered_at, seq').eq('user_id', ownerId).eq('batch_id', batchId).order('seq').range(from, from + 999)
    if (error) check({ data, error })
    out.push(...((data || []) as typeof out))
    if (!data || data.length < 1000) break
  }
  return out
}

export const labelUrl = (slug: string, serial: string) => serialUrl(appBaseUrl(), slug, serial)

// ── Public registration hooks (called from pages/warranty + its API) ─────────

interface PageRef { id: string; user_id: string; serial_mode?: string | null }
type Outcome = 'view' | 'registered' | 'duplicate' | 'unknown' | 'void'

function device(ua: string): string {
  if (/iphone|ipad|ios/i.test(ua)) return 'ios'
  if (/android/i.test(ua)) return 'android'
  if (/windows|macintosh|mac os|linux|cros/i.test(ua)) return 'desktop'
  return 'other'
}
function country(headers: IncomingHttpHeaders): string | null {
  const ok = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) && !/^(xx|t1)$/i.test(v.trim()) ? v.trim().toUpperCase() : null)
  const geo = headers['x-nf-geo']
  if (typeof geo === 'string' && geo) { try { const c = ok(JSON.parse(Buffer.from(geo, 'base64').toString('utf8'))?.country?.code); if (c) return c } catch { /* malformed */ } }
  return ok(headers['x-country']) || ok(headers['cf-ipcountry'])
}
function clientIp(headers: IncomingHttpHeaders, remote?: string | null): string {
  const nf = headers['x-nf-client-connection-ip']
  return (typeof nf === 'string' && nf.trim()) || String(headers['x-forwarded-for'] || '').split(',')[0].trim() || remote || ''
}

/** Serial mode of a registration page (column added by migration 301; missing → 'free'). */
export async function pageSerialMode(pageId: string): Promise<'free' | 'validated'> {
  const { data, error } = await supabaseAdmin().from('warranty_registration_pages').select('serial_mode').eq('id', pageId).maybeSingle()
  if (error) return 'free'
  return (data as { serial_mode?: string } | null)?.serial_mode === 'validated' ? 'validated' : 'free'
}

export interface SerialLookup { id: string; serial: string; status: 'unused' | 'registered' | 'void'; batch_id: string }

export async function findSerial(page: PageRef, raw: unknown): Promise<SerialLookup | null> {
  const s = normalizeSerial(raw)
  if (!s) return null
  const { data, error } = await supabaseAdmin().from('warranty_serials').select('id, serial, status, batch_id')
    .eq('user_id', page.user_id).eq('page_id', page.id).eq('serial', s).maybeSingle()
  if (error) return null
  return (data as SerialLookup | null) || null
}

/** Record a scan / attempt (never throws, never blocks the page). */
export async function recordScan(page: PageRef, p: { serial: SerialLookup | null; text: string | null; outcome: Outcome; headers: IncomingHttpHeaders; remote?: string | null }): Promise<void> {
  try {
    const db = supabaseAdmin()
    const ua = String(p.headers['user-agent'] || '')
    if (/bot|crawl|spider|preview|facebookexternalhit|whatsapp/i.test(ua) && p.outcome === 'view') return
    await db.from('warranty_scans').insert({
      user_id: page.user_id, page_id: page.id, serial_id: p.serial?.id || null, batch_id: p.serial?.batch_id || null,
      serial_text: p.text ? p.text.slice(0, 60) : null, outcome: p.outcome, country: country(p.headers), device: device(ua),
      ip_hash: hashClickIp(clientIp(p.headers, p.remote).slice(0, 64)),
    })
    if (p.serial && p.outcome === 'view') await db.rpc('warranty_serial_scanned', { p_serial: p.serial.id })
  } catch { /* analytics never break registration */ }
}

export type SerialCheck = { ok: true; serial: SerialLookup | null } | { ok: false; code: 'serial_unknown' | 'serial_used' | 'serial_void'; serial: SerialLookup | null }

/**
 * Registration check: on a 'validated' page the serial must be one of the
 * page's printed serials and still unused. On a 'free' page a known serial
 * that is already used is still refused (a copied label), anything else passes.
 */
export async function checkSerialForRegistration(page: PageRef, raw: unknown): Promise<SerialCheck> {
  const mode = page.serial_mode === 'validated' || page.serial_mode === 'free' ? page.serial_mode : await pageSerialMode(page.id)
  const found = await findSerial(page, raw)
  if (found?.status === 'registered') return { ok: false, code: 'serial_used', serial: found }
  if (found?.status === 'void') return { ok: false, code: 'serial_void', serial: found }
  if (mode === 'validated' && !found) return { ok: false, code: 'serial_unknown', serial: null }
  return { ok: true, serial: found }
}

/** After the warranty row exists: claim the serial (race-safe). False = someone else got it first. */
export async function claimSerial(serial: SerialLookup | null, warrantyId: string): Promise<boolean> {
  if (!serial) return true
  const { data, error } = await supabaseAdmin().rpc('warranty_claim_serial', { p_serial: serial.id, p_warranty: warrantyId })
  if (error) { console.error('[warranty-serials] claim failed:', error.message); return true }
  return data === true
}

// ── Analytics ────────────────────────────────────────────────────────────────

const byCount = (o: Record<string, number>) => Object.entries(o).map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)).slice(0, 10)

/** Scans of the last `days` days in the account's time zone; a year is drawn in weeks. */
export async function scanAnalytics(db: DB, ownerId: string, days: number, pageId?: string | null, now = new Date()) {
  const tz = await accountTz(db, ownerId)
  const step: 'day' | 'week' = days > 90 ? 'week' : 'day'
  const today = dayKeyInTz(now, tz)
  // Weeks begin on Monday: the first one is taken whole.
  const back = step === 'week' ? 52 * 7 + (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7 : days - 1
  const s = check(await db.rpc('warranty_scan_stats', { p_user: ownerId, p_since: dayStartInTz(now, tz, back).toISOString(), p_tz: tz, p_step: step, p_page: pageId || null })) as {
    totals: Record<Outcome, number>; countries: Record<string, number>; devices: Record<string, number>; trend: { day: string; views: number; registered: number }[]
  }
  const found = new Map(s.trend.map(d => [d.day, d]))
  const trend = Array.from({ length: step === 'week' ? 53 : days }, (_, i) => {
    const day = addDays(today, i * (step === 'week' ? 7 : 1) - back)
    return found.get(day) || { day, views: 0, registered: 0 }
  })
  const n = (k: Outcome) => s.totals[k] || 0
  return {
    totals: { views: n('view'), registered: n('registered'), duplicate: n('duplicate'), unknown: n('unknown'), void: n('void') },
    countries: byCount(s.countries), devices: byCount(s.devices), trend, trend_step: step,
  }
}

export const BATCHES_PER_PAGE = 50
/** One page of the batches, newest first, with how many labels are registered, scanned and still printable. */
export async function listBatches(db: DB, ownerId: string, page = 1) {
  const { data, error, count } = await db.from('warranty_serial_batches').select('id, page_id, name, prefix, quantity, label_layout, notes, created_at', { count: 'exact' })
    .eq('user_id', ownerId).order('created_at', { ascending: false }).order('id').range((page - 1) * BATCHES_PER_PAGE, page * BATCHES_PER_PAGE - 1)
  const past = totalPastEnd(error)
  if (error && past === null) check({ data, error })
  const rows = (data || []) as { id: string }[]
  const counts = rows.length ? check(await db.rpc('warranty_batch_counts', { p_user: ownerId, p_batches: rows.map(b => b.id) })) as { batch_id: string; registered: number; scanned: number; printable: number }[] : []
  const of = new Map(counts.map(({ batch_id, ...c }) => [batch_id, c]))
  return { batches: rows.map(b => ({ ...b, ...(of.get(b.id) || { registered: 0, scanned: 0, printable: 0 }) })), batches_total: past ?? (count || 0) }
}
