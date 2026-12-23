// Customer map (roadmap #120) — geocoding, captured locations, map data.
//
// Points come from (best first): a location the customer shared on WhatsApp,
// a commerce order's delivery point, a visit check-in, a pin set on the map,
// or an address (commerce order / contact address field) that is geocoded.
// Geocoding: OpenStreetMap Nominatim by default (no key; its usage policy
// allows ~1 request per second with an identifying User-Agent, so lookups run
// one by one from the cron with a global 1-per-second gate and a shared
// cache), or the account's own LocationIQ / OpenCage key.
//
// Platform env (optional): NOMINATIM_URL (self-hosted instance),
// NOMINATIM_EMAIL (contact address sent with requests, recommended by the
// policy), NOMINATIM_USER_AGENT.
import axios from 'axios'
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { MIN_GAP_MS, addressFromFields, normalizeAddress, orderAddress, parseResponse, queryKey, requestUrl, sharedLocation, type Geocoder, type GeoHit } from './core/geocode'
import { addUsage, check, fieldAccess, underLimit, usageThisMonth, type DB } from './server'
import { applyAccess, type RecordAccess } from '@/lib/governance/scope'

export interface FieldSettings {
  user_id: string; geocoder: Geocoder | 'off'; has_key: boolean; key_last4: string | null; auto_geocode: boolean
  address_field: string | null; default_country: string | null; start_lat: number | null; start_lng: number | null; start_label: string | null
  checkin_radius_m: number
}
const DEFAULTS: Omit<FieldSettings, 'user_id'> = {
  geocoder: 'nominatim', has_key: false, key_last4: null, auto_geocode: true, address_field: null, default_country: null,
  start_lat: null, start_lng: null, start_label: null, checkin_radius_m: 300,
}

interface SettingsRow extends Omit<FieldSettings, 'has_key' | 'key_last4'> { geocoder_key_enc: string | null; geocoder_key_last4: string | null }

export async function loadFieldSettings(db: DB, ownerId: string): Promise<FieldSettings & { key: string | null }> {
  const { data, error } = await db.from('field_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) check({ data, error })
  const r = data as SettingsRow | null
  if (!r) return { user_id: ownerId, ...DEFAULTS, key: null }
  return {
    user_id: ownerId, geocoder: r.geocoder, has_key: !!r.geocoder_key_enc, key_last4: r.geocoder_key_last4, auto_geocode: r.auto_geocode,
    address_field: r.address_field, default_country: r.default_country, start_lat: r.start_lat, start_lng: r.start_lng, start_label: r.start_label,
    checkin_radius_m: r.checkin_radius_m,
    key: r.geocoder_key_enc ? decryptSecret(r.geocoder_key_enc, `field-geocoder:${ownerId}`) : null,
  }
}

export const publicSettings = (s: FieldSettings & { key?: string | null }): FieldSettings => { const { key: _k, ...rest } = s; return rest }

export async function saveFieldSettings(db: DB, ownerId: string, b: Record<string, unknown>): Promise<void> {
  const patch: Record<string, unknown> = { user_id: ownerId, updated_at: new Date().toISOString() }
  if (['nominatim', 'locationiq', 'opencage', 'off'].includes(String(b.geocoder))) patch.geocoder = b.geocoder
  if (typeof b.auto_geocode === 'boolean') patch.auto_geocode = b.auto_geocode
  if (b.address_field !== undefined) patch.address_field = typeof b.address_field === 'string' && b.address_field.trim() ? b.address_field.trim().slice(0, 60) : null
  if (b.default_country !== undefined) patch.default_country = typeof b.default_country === 'string' && /^[A-Za-z]{2}$/.test(b.default_country) ? b.default_country.toUpperCase() : null
  if (b.start_lat !== undefined || b.start_lng !== undefined) {
    const lat = Number(b.start_lat), lng = Number(b.start_lng)
    const ok = b.start_lat !== null && b.start_lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    patch.start_lat = ok ? lat : null
    patch.start_lng = ok ? lng : null
  }
  if (b.start_label !== undefined) patch.start_label = typeof b.start_label === 'string' && b.start_label.trim() ? b.start_label.trim().slice(0, 120) : null
  if (b.checkin_radius_m !== undefined) { const n = Number(b.checkin_radius_m); if (Number.isInteger(n) && n >= 25 && n <= 50000) patch.checkin_radius_m = n }
  if (b.geocoder_key !== undefined) {
    const k = typeof b.geocoder_key === 'string' ? b.geocoder_key.trim() : ''
    if (k && !/^[A-Za-z0-9._-]{8,200}$/.test(k)) throw Object.assign(new Error('invalid key'), { code: 'invalid_key' })
    patch.geocoder_key_enc = k ? encryptSecret(k, `field-geocoder:${ownerId}`) : null
    patch.geocoder_key_last4 = k ? k.slice(-4) : null
  }
  check(await db.from('field_settings').upsert(patch, { onConflict: 'user_id' }))
}

// ── Geocoding ────────────────────────────────────────────────────────────────

const UA = () => process.env.NOMINATIM_USER_AGENT || 'WABEK-CRM/1.0 (+https://waabek.com)'
const hashKey = (k: string) => createHash('sha256').update(k).digest('hex')

export type GeocodeOutcome = { status: 'ok'; hit: GeoHit; provider: string; cached: boolean } | { status: 'not_found' | 'failed' | 'busy' | 'no_provider' | 'limit'; provider?: string }

/** One address → point. Uses the shared cache first; one call per provider gate. */
export async function geocodeAddress(db: DB, ownerId: string, address: string, s: FieldSettings & { key: string | null }, opts: { lang?: string; skipUsage?: boolean } = {}): Promise<GeocodeOutcome> {
  if (s.geocoder === 'off') return { status: 'no_provider' }
  const provider: Geocoder = s.geocoder !== 'nominatim' && s.key ? s.geocoder : 'nominatim'
  const qk = hashKey(queryKey(address, s.default_country))
  const { data: cached } = await db.from('geocode_cache').select('lat, lng, found, provider').eq('query_hash', qk).maybeSingle()
  if (cached) {
    const c = cached as { lat: number | null; lng: number | null; found: boolean; provider: string }
    return c.found && c.lat !== null && c.lng !== null ? { status: 'ok', hit: { lat: c.lat, lng: c.lng, label: null }, provider: c.provider, cached: true } : { status: 'not_found', provider: c.provider }
  }
  if (!opts.skipUsage) {
    const [access, used] = await Promise.all([fieldAccess(ownerId), usageThisMonth(db, ownerId)])
    if (!underLimit(access.limits.map, used.geocodes)) return { status: 'limit' }
  }
  // One request per gap per provider (and per key for paid providers), across all instances.
  const gate = provider === 'nominatim' ? 'field:geocode:nominatim' : `field:geocode:${provider}:${ownerId}`
  if (!(await hitRateLimit(gate, 1, Math.max(1, Math.ceil(MIN_GAP_MS[provider] / 1000))))) return { status: 'busy', provider }
  try {
    const url = new URL(requestUrl(provider, address, { key: s.key, country: s.default_country, lang: opts.lang, nominatimBase: process.env.NOMINATIM_URL }))
    if (provider === 'nominatim' && process.env.NOMINATIM_EMAIL) url.searchParams.set('email', process.env.NOMINATIM_EMAIL)
    const r = await axios.get(url.toString(), { timeout: 8000, headers: { 'User-Agent': UA(), Accept: 'application/json' }, validateStatus: () => true })
    if (!opts.skipUsage) await addUsage(db, ownerId, 'geocodes', 1)
    if (r.status === 404 && provider === 'locationiq') {
      await db.from('geocode_cache').upsert({ query_hash: qk, lat: null, lng: null, found: false, provider }, { onConflict: 'query_hash' })
      return { status: 'not_found', provider }
    }
    if (r.status >= 400) { console.error(`[field-geo] ${provider} HTTP ${r.status}`); return { status: 'failed', provider } }
    const hit = parseResponse(provider, r.data)
    await db.from('geocode_cache').upsert({ query_hash: qk, lat: hit?.lat ?? null, lng: hit?.lng ?? null, found: !!hit, provider }, { onConflict: 'query_hash' })
    return hit ? { status: 'ok', hit, provider, cached: false } : { status: 'not_found', provider }
  } catch (e) {
    console.error(`[field-geo] ${provider} failed:`, (e as Error)?.message)
    return { status: 'failed', provider }
  }
}

export interface LocationInput { lat?: number | null; lng?: number | null; address?: string | null; source: 'wa_location' | 'order' | 'address_field' | 'manual' | 'visit' | 'import'; accuracy_m?: number | null }

const RANK: Record<LocationInput['source'], number> = { manual: 5, wa_location: 4, visit: 3, order: 2, address_field: 1, import: 1 }

/**
 * Set a contact's point. A better source never gets overwritten by a weaker
 * automatic one (a pin set by hand beats a later order address).
 */
export async function setContactLocation(db: DB, ownerId: string, contactId: string, p: LocationInput, opts: { force?: boolean } = {}): Promise<void> {
  const { data: cur } = await db.from('geo_locations').select('id, source, status').eq('contact_id', contactId).maybeSingle()
  const c = cur as { id: string; source: LocationInput['source']; status: string } | null
  if (c && !opts.force && c.status === 'ok' && RANK[c.source] > RANK[p.source]) return
  const hasPoint = typeof p.lat === 'number' && typeof p.lng === 'number'
  const row = {
    user_id: ownerId, contact_id: contactId, lat: hasPoint ? p.lat : null, lng: hasPoint ? p.lng : null,
    address: p.address ? p.address.slice(0, 500) : null, source: p.source, status: hasPoint ? 'ok' : 'pending',
    accuracy_m: p.accuracy_m ?? null, provider: hasPoint ? null : undefined, attempts: 0,
    geocoded_at: hasPoint ? new Date().toISOString() : null, updated_at: new Date().toISOString(),
  }
  if (c) check(await db.from('geo_locations').update(row).eq('id', c.id))
  else {
    const r = await db.from('geo_locations').insert(row)
    if (r.error && (r.error as { code?: string }).code !== '23505') check(r as { data: unknown; error: unknown })
  }
}

/**
 * Inbound hook (webhook.ts / wa-web-events.ts): a customer shared a location
 * on WhatsApp → their map point. Passive: never replies, never throws.
 */
export async function captureSharedLocation(p: { ownerId: string; contactId: string | null | undefined; location: unknown }): Promise<void> {
  try {
    if (!p.contactId || !p.location) return
    const loc = sharedLocation(p.location)
    if (!loc) return
    const access = await fieldAccess(p.ownerId)
    if (!access.features.map) return
    await setContactLocation(supabaseAdmin(), p.ownerId, p.contactId, { lat: loc.lat, lng: loc.lng, address: loc.address, source: 'wa_location' })
  } catch (e) {
    console.error('[field-geo] capture location failed:', (e as Error)?.message)
  }
}

/**
 * Contacts without a point: add a pending row from their latest order
 * address (or a point straight away when the order has one) or the address
 * custom field. Returns how many rows were added.
 */
export async function discoverAddresses(db: DB, ownerId: string, s: FieldSettings, limit = 500): Promise<number> {
  const { data: known } = await db.from('geo_locations').select('contact_id').eq('user_id', ownerId).not('contact_id', 'is', null).limit(20000)
  const have = new Set(((known || []) as { contact_id: string }[]).map(r => r.contact_id))
  let added = 0
  // Orders with a delivery address (newest first, one per contact).
  const { data: orders } = await db.from('commerce_orders').select('contact_id, address, created_at').eq('user_id', ownerId).not('contact_id', 'is', null).not('address', 'is', null)
    .order('created_at', { ascending: false }).limit(2000)
  for (const o of (orders || []) as { contact_id: string; address: unknown }[]) {
    if (added >= limit) break
    if (have.has(o.contact_id)) continue
    const a = orderAddress(o.address)
    if (!a) continue
    have.add(o.contact_id)
    await setContactLocation(db, ownerId, o.contact_id, { lat: a.lat, lng: a.lng, address: a.address, source: 'order' })
    added++
  }
  // Address custom field.
  if (added < limit) {
    for (let from = 0; from < 20000 && added < limit; from += 1000) {
      const { data: cs, error } = await db.from('contacts').select('id, custom_fields').eq('user_id', ownerId).not('custom_fields', 'is', null).range(from, from + 999)
      if (error || !cs?.length) break
      for (const c of cs as { id: string; custom_fields: unknown }[]) {
        if (added >= limit) break
        if (have.has(c.id)) continue
        const addr = addressFromFields(c.custom_fields, s.address_field)
        if (!addr) continue
        have.add(c.id)
        await setContactLocation(db, ownerId, c.id, { address: addr, source: 'address_field' })
        added++
      }
      if (cs.length < 1000) break
    }
  }
  return added
}

/** Cron: geocode pending addresses one by one until the deadline. */
export async function runGeocodeSweep(db: DB, deadlineMs: number): Promise<{ done: number; not_found: number; failed: number }> {
  const out = { done: 0, not_found: 0, failed: 0 }
  const { data: rows } = await db.from('geo_locations').select('id, user_id, address, attempts').eq('status', 'pending').lt('attempts', 4).order('updated_at').limit(40)
  const settings = new Map<string, (FieldSettings & { key: string | null }) | null>()
  for (const r of (rows || []) as { id: string; user_id: string; address: string | null; attempts: number }[]) {
    if (Date.now() > deadlineMs - 2500) break
    let s = settings.get(r.user_id)
    if (s === undefined) {
      const access = await fieldAccess(r.user_id).catch(() => null)
      s = access?.features.map ? await loadFieldSettings(db, r.user_id).catch(() => null) : null
      if (s && !s.auto_geocode) s = null
      settings.set(r.user_id, s)
    }
    const addr = normalizeAddress(r.address)
    if (!s || !addr) {
      if (!addr) await db.from('geo_locations').update({ status: 'not_found', updated_at: new Date().toISOString() }).eq('id', r.id)
      continue
    }
    const g = await geocodeAddress(db, r.user_id, addr, s)
    if (g.status === 'busy') { await new Promise(res => setTimeout(res, 1100)); continue }
    if (g.status === 'limit' || g.status === 'no_provider') { settings.set(r.user_id, null); continue }
    if (g.status === 'ok') {
      out.done++
      await db.from('geo_locations').update({ lat: g.hit.lat, lng: g.hit.lng, status: 'ok', provider: g.provider, geocoded_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', r.id)
    } else if (g.status === 'not_found') {
      out.not_found++
      await db.from('geo_locations').update({ status: 'not_found', provider: g.provider || null, attempts: r.attempts + 1, updated_at: new Date().toISOString() }).eq('id', r.id)
    } else {
      out.failed++
      await db.from('geo_locations').update({ status: r.attempts + 1 >= 4 ? 'failed' : 'pending', attempts: r.attempts + 1, updated_at: new Date().toISOString() }).eq('id', r.id)
    }
  }
  return out
}

// ── Map data ─────────────────────────────────────────────────────────────────

export interface MapPoint {
  contact_id: string; name: string | null; phone: string; lat: number; lng: number; address: string | null; source: string
  lifecycle_stage: string | null; tags: string[]; owner_id: string | null; last_visit_at: string | null; open_visit: { id: string; planned_date: string | null; status: string } | null
}

/** Every located contact of the account (filters are applied in the browser). */
export async function mapPoints(db: DB, ownerId: string, access: RecordAccess): Promise<{ points: MapPoint[]; pending: number; not_found: number; total_contacts: number }> {
  const geo: { contact_id: string; lat: number; lng: number; address: string | null; source: string }[] = []
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db.from('geo_locations').select('contact_id, lat, lng, address, source').eq('user_id', ownerId).eq('status', 'ok').not('contact_id', 'is', null).range(from, from + 999)
    if (error) check({ data, error })
    geo.push(...((data || []) as typeof geo))
    if (!data || data.length < 1000) break
  }
  const ids = geo.map(g => g.contact_id)
  const contacts = new Map<string, { name: string | null; phone: string; lifecycle_stage: string | null; tags: string[] | null; owner_id: string | null }>()
  const lastVisit = new Map<string, string>()
  const openVisit = new Map<string, { id: string; planned_date: string | null; status: string }>()
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300)
    const [{ data: cs }, { data: vs }] = await Promise.all([
      applyAccess(db.from('contacts').select('id, name, phone, lifecycle_stage, tags, owner_id').eq('user_id', ownerId).in('id', chunk), access, 'contact'),
      db.from('field_visits').select('id, contact_id, status, planned_date, checkout_at').eq('user_id', ownerId).in('contact_id', chunk).order('checkout_at', { ascending: false, nullsFirst: false }).limit(3000),
    ])
    for (const c of (cs || []) as ({ id: string } & Parameters<typeof contacts.set>[1])[]) contacts.set(c.id, c)
    for (const v of (vs || []) as { id: string; contact_id: string; status: string; planned_date: string | null; checkout_at: string | null }[]) {
      if (v.status === 'done' && v.checkout_at && !lastVisit.has(v.contact_id)) lastVisit.set(v.contact_id, v.checkout_at)
      if ((v.status === 'planned' || v.status === 'in_progress') && !openVisit.has(v.contact_id)) openVisit.set(v.contact_id, { id: v.id, planned_date: v.planned_date, status: v.status })
    }
  }
  const points: MapPoint[] = []
  for (const g of geo) {
    const c = contacts.get(g.contact_id)
    if (!c) continue
    points.push({
      contact_id: g.contact_id, name: c.name, phone: c.phone, lat: g.lat, lng: g.lng, address: g.address, source: g.source,
      lifecycle_stage: c.lifecycle_stage || null, tags: c.tags || [], owner_id: c.owner_id || null,
      last_visit_at: lastVisit.get(g.contact_id) || null, open_visit: openVisit.get(g.contact_id) || null,
    })
  }
  const [{ count: pending }, { count: notFound }, { count: total }] = await Promise.all([
    db.from('geo_locations').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('status', 'pending'),
    db.from('geo_locations').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).in('status', ['not_found', 'failed']),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
  ])
  return { points, pending: pending || 0, not_found: notFound || 0, total_contacts: total || 0 }
}
