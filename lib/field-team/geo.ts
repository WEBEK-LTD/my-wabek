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
import { MIN_GAP_MS, addressFromFields, addressKeys, normalizeAddress, orderAddress, parseResponse, queryKey, requestUrl, sharedLocation, type Geocoder, type GeoHit } from './core/geocode'
import { readPoint } from './core/route'
import { addUsage, badRequest, check, fieldAccess, underLimit, usageThisMonth, type DB } from './server'
import { applyAccess, type RecordAccess } from '@/lib/governance/scope'
import { chunks, runLimited } from '@/lib/contacts-query'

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

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim())
const NEEDS_KEY = ['locationiq', 'opencage']
/** Rows with an address still to be looked up. */
const WAITING = 'status.eq.pending,look_up.not.is.null'

/** Save the map settings. A value that cannot be used is refused with the name of its field. */
export async function saveFieldSettings(db: DB, ownerId: string, b: Record<string, unknown>): Promise<void> {
  const cur = await loadFieldSettings(db, ownerId)
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { user_id: ownerId, updated_at: now }
  const provider = b.geocoder === undefined ? cur.geocoder : b.geocoder as FieldSettings['geocoder']
  if (!['nominatim', 'locationiq', 'opencage', 'off'].includes(String(provider))) throw badRequest('invalid_geocoder', 'Choose an address look-up service', 'geocoder')
  const switched = provider !== cur.geocoder
  patch.geocoder = provider
  if (typeof b.auto_geocode === 'boolean') patch.auto_geocode = b.auto_geocode
  if (b.address_field !== undefined) patch.address_field = typeof b.address_field === 'string' && b.address_field.trim() ? b.address_field.trim().slice(0, 60) : null
  if (b.default_country !== undefined) {
    if (!blank(b.default_country) && !/^[A-Za-z]{2}$/.test(String(b.default_country))) throw badRequest('invalid_country', 'Enter the two-letter country code, e.g. SA', 'default_country')
    patch.default_country = blank(b.default_country) ? null : String(b.default_country).toUpperCase()
  }
  if (b.start_lat !== undefined || b.start_lng !== undefined) {
    const none = blank(b.start_lat) && blank(b.start_lng)
    const p = none ? null : readPoint(b.start_lat, b.start_lng)
    if (!none && !p) throw badRequest('invalid_point', 'Enter both coordinates, for example 24.7136 and 46.6753', 'start_lat')
    patch.start_lat = p?.lat ?? null
    patch.start_lng = p?.lng ?? null
  }
  if (b.start_label !== undefined) patch.start_label = typeof b.start_label === 'string' && b.start_label.trim() ? b.start_label.trim().slice(0, 120) : null
  if (b.checkin_radius_m !== undefined) {
    const n = blank(b.checkin_radius_m) ? NaN : Number(b.checkin_radius_m)
    if (!(Number.isInteger(n) && n >= 25 && n <= 50000)) throw badRequest('invalid_radius', 'The distance is 25 to 50,000 m', 'checkin_radius_m')
    patch.checkin_radius_m = n
  }
  const key = typeof b.geocoder_key === 'string' ? b.geocoder_key.trim() : ''
  if (key && !/^[A-Za-z0-9._-]{8,200}$/.test(key)) throw badRequest('invalid_key', 'This API key does not look right', 'geocoder_key')
  // A key belongs to one service: it is never sent to another one.
  if (key || switched || b.geocoder_key !== undefined) {
    patch.geocoder_key_enc = key ? encryptSecret(key, `field-geocoder:${ownerId}`) : null
    patch.geocoder_key_last4 = key ? key.slice(-4) : null
  }
  if (NEEDS_KEY.includes(provider) && !(patch.geocoder_key_enc === undefined ? cur.has_key : key)) throw badRequest('key_required', 'Enter the API key of this service', 'geocoder_key')

  // The job compares the addresses at once; all of them when they come from another field.
  patch.discover_at = now
  patch.discover_from = null
  if (patch.address_field !== undefined && patch.address_field !== cur.address_field) patch.discover_all = true
  check(await db.from('field_settings').upsert(patch, { onConflict: 'user_id' }))
  // Look-ups that waited for these settings go on, and another service may know what this one did not.
  await db.from('geo_locations').update({ retry_at: null }).eq('user_id', ownerId).or(WAITING).not('retry_at', 'is', null)
  if (switched && provider !== 'off') await db.from('geo_locations').update({ status: 'pending', attempts: 0, retry_at: null, updated_at: now }).eq('user_id', ownerId).in('status', ['not_found', 'failed']).not('address', 'is', null)
}

/** The map was opened: its addresses are compared by the job, now and every hour while the map is in use. */
export async function noteMapOpened(db: DB, ownerId: string): Promise<void> {
  const { data } = await db.from('field_settings').select('map_opened_at, discover_at').eq('user_id', ownerId).maybeSingle()
  const r = data as { map_opened_at: string | null; discover_at: string | null } | null
  if (r?.discover_at && r.map_opened_at && Date.now() - Date.parse(r.map_opened_at) < 3600_000) return
  const now = new Date().toISOString()
  const { error } = await db.from('field_settings').upsert({ user_id: ownerId, map_opened_at: now, ...(r?.discover_at ? {} : { discover_at: now }) }, { onConflict: 'user_id' })
  if (error) console.error('[field-geo] map mark failed:', error.message)
}

// ── Geocoding ────────────────────────────────────────────────────────────────

const UA = () => process.env.NOMINATIM_USER_AGENT || 'WABEK-CRM/1.0 (+https://waabek.com)'
const hashKey = (k: string) => createHash('sha256').update(k).digest('hex')

export type GeocodeOutcome = { status: 'ok'; hit: GeoHit; provider: string; cached: boolean } | { status: 'not_found' | 'failed' | 'refused' | 'busy' | 'no_provider' | 'limit'; provider?: string }

const NOT_FOUND_DAYS = 30

/**
 * One address → point. Uses the shared cache first; one call per provider gate.
 * 'refused': the service does not accept our requests for now (key, credit, rate).
 */
export async function geocodeAddress(db: DB, ownerId: string, address: string, s: FieldSettings & { key: string | null }, opts: { lang?: string; skipUsage?: boolean } = {}): Promise<GeocodeOutcome> {
  if (s.geocoder === 'off') return { status: 'no_provider' }
  const provider: Geocoder = s.geocoder !== 'nominatim' && s.key ? s.geocoder : 'nominatim'
  const qk = hashKey(`${provider}|${queryKey(address, s.default_country)}`)
  const remember = (hit: GeoHit | null) => db.from('geocode_cache')
    .upsert({ query_hash: qk, lat: hit?.lat ?? null, lng: hit?.lng ?? null, found: !!hit, provider, created_at: new Date().toISOString() }, { onConflict: 'query_hash' })
  const { data: cached } = await db.from('geocode_cache').select('lat, lng, found, provider, created_at').eq('query_hash', qk).maybeSingle()
  const c = cached as { lat: number | null; lng: number | null; found: boolean; provider: string; created_at: string } | null
  if (c && (c.found || Date.now() - Date.parse(c.created_at) < NOT_FOUND_DAYS * 86400_000)) {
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
      await remember(null)
      return { status: 'not_found', provider }
    }
    if (r.status >= 400) { console.error(`[field-geo] ${provider} HTTP ${r.status}`); return { status: [401, 402, 403, 429].includes(r.status) ? 'refused' : 'failed', provider } }
    const hit = parseResponse(provider, r.data)
    await remember(hit)
    return hit ? { status: 'ok', hit, provider, cached: false } : { status: 'not_found', provider }
  } catch (e) {
    console.error(`[field-geo] ${provider} failed:`, (e as Error)?.message)
    return { status: 'failed', provider }
  }
}

export interface LocationInput { lat?: number | null; lng?: number | null; address?: string | null; source: 'wa_location' | 'order' | 'address_field' | 'manual' | 'visit' | 'import'; accuracy_m?: number | null }

const RANK: Record<LocationInput['source'], number> = { manual: 5, wa_location: 4, visit: 3, order: 2, address_field: 1, import: 1 }

interface GeoRow { id: string; source: LocationInput['source']; status: string; address: string | null; look_up: string | null }

const sameAddress = (a: string | null, b: string | null) => queryKey(a || '', null) === queryKey(b || '', null)

/** What a new point or address changes on a customer's row; null = nothing. `again`: look an address up again that was not found. */
function geoPatch(c: GeoRow | null, p: LocationInput, again = false): Record<string, unknown> | null {
  const now = new Date().toISOString()
  const address = p.address ? p.address.slice(0, 500) : null
  const clean = { look_up: null, look_up_source: null, retry_at: null, attempts: 0, checked_at: now, updated_at: now }
  if (typeof p.lat === 'number' && typeof p.lng === 'number') {
    return { ...clean, lat: p.lat, lng: p.lng, address, source: p.source, status: 'ok', accuracy_m: p.accuracy_m ?? null, provider: null, geocoded_at: now }
  }
  if (c && !(again && c.status !== 'ok') && sameAddress(c.look_up ?? c.address, address)) return null
  // The pin stays where it is until the new address has been found.
  if (c?.status === 'ok') return sameAddress(c.address, address) ? clean : { ...clean, look_up: address, look_up_source: p.source }
  return { ...clean, lat: null, lng: null, address, source: p.source, status: 'pending', accuracy_m: null, geocoded_at: null }
}

const GEO_COLUMNS = 'id, source, status, address, look_up'

/**
 * Set a contact's point, or an address to look up. A better source never gets
 * overwritten by a weaker automatic one (a pin set by hand beats a later order
 * address), and a pin is only replaced once the new address has been found.
 */
export async function setContactLocation(db: DB, ownerId: string, contactId: string, p: LocationInput, opts: { force?: boolean } = {}): Promise<void> {
  const { data: cur } = await db.from('geo_locations').select(GEO_COLUMNS).eq('contact_id', contactId).maybeSingle()
  const c = cur as GeoRow | null
  if (c && !opts.force && c.status === 'ok' && RANK[c.source] > RANK[p.source]) return
  const patch = geoPatch(c, p, opts.force)
  if (!patch) return
  if (c) check(await db.from('geo_locations').update(patch).eq('id', c.id))
  else {
    const r = await db.from('geo_locations').insert({ user_id: ownerId, contact_id: contactId, ...patch })
    if (r.error && (r.error as { code?: string }).code !== '23505') check(r as { data: unknown; error: unknown })
  }
}

/** Keep an address that was not found by hand look-up; a customer who has a pin keeps it. */
export async function keepUnfoundAddress(db: DB, ownerId: string, contactId: string, address: string, found: 'not_found' | 'pending'): Promise<boolean> {
  const { data: cur } = await db.from('geo_locations').select(GEO_COLUMNS).eq('contact_id', contactId).maybeSingle()
  if ((cur as GeoRow | null)?.status === 'ok') return true
  await setContactLocation(db, ownerId, contactId, { address, source: 'manual' }, { force: true })
  if (found === 'not_found') await db.from('geo_locations').update({ status: 'not_found' }).eq('contact_id', contactId).eq('status', 'pending')
  return false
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

const DISCOVER_PAGE = 500

/**
 * One page of customers whose order address or address field is new or changed
 * since it was last compared: they get a row to look up (or a point straight
 * away when the order has one). Returns where the next page starts, or null.
 */
async function discoverPage(db: DB, ownerId: string, s: FieldSettings, from: string | null, all: boolean): Promise<string | null> {
  const [part, after] = (from || 'order:').split(':')
  const orders = part === 'order'
  const args = { p_user: ownerId, p_after: after || null, p_limit: DISCOVER_PAGE }
  const rows = (check(await (orders ? db.rpc('field_order_addresses', args) : db.rpc('field_contact_addresses', { ...args, p_keys: addressKeys(s.address_field), p_all: all }))) || []) as
    { contact_id: string; geo_id: string | null; address?: unknown; fields?: unknown }[]
  const known = new Map<string, GeoRow>()
  for (const ids of chunks(rows.flatMap(r => r.geo_id || []), 200)) {
    for (const g of (check(await db.from('geo_locations').select(GEO_COLUMNS).in('id', ids)) || []) as GeoRow[]) known.set(g.id, g)
  }
  const add: Record<string, unknown>[] = [], change: { id: string; patch: Record<string, unknown> }[] = [], same: string[] = []
  for (const r of rows) {
    let p: LocationInput | null
    if (orders) {
      const a = orderAddress(r.address)
      p = a && { lat: a.lat, lng: a.lng, address: a.address, source: 'order' }
    } else {
      const address = addressFromFields(r.fields, s.address_field)
      p = address ? { address, source: 'address_field' } : null
    }
    const c = r.geo_id ? known.get(r.geo_id) || null : null
    if (r.geo_id && !c) continue
    if (!p) { if (c && !orders) same.push(c.id); continue }
    // An address of a better source that still waits for its look-up goes first.
    const patch = c && c.status === 'pending' && RANK[c.source] > RANK[p.source] ? null : geoPatch(c, p)
    if (!c) add.push({ user_id: ownerId, contact_id: r.contact_id, ...patch })
    else if (patch) change.push({ id: c.id, patch })
    else same.push(c.id)
  }
  if (add.length) {
    const { error } = await db.from('geo_locations').insert(add)
    // Someone was placed meanwhile (23505): the others one by one.
    if (error && error.code !== '23505') check({ data: null, error })
    if (error) for (const row of add) await db.from('geo_locations').insert(row)
  }
  await runLimited(change, 8, async c => { check(await db.from('geo_locations').update(c.patch).eq('id', c.id)) })
  for (const ids of chunks(same, 200)) await db.from('geo_locations').update({ checked_at: new Date().toISOString() }).in('id', ids)
  if (rows.length === DISCOVER_PAGE) return `${part}:${rows[rows.length - 1].contact_id}`
  return orders ? 'field:' : null
}

/** Cron: find new and changed addresses, page by page, the longest waiting account first. */
export async function runDiscovery(db: DB, deadlineMs: number, now = new Date()): Promise<{ accounts: number }> {
  const due = (check(await db.from('field_settings').select('user_id, discover_at, discover_from, discover_all, map_opened_at').lte('discover_at', now.toISOString()).order('discover_at').limit(20)) || []) as
    { user_id: string; discover_at: string; discover_from: string | null; discover_all: boolean; map_opened_at: string | null }[]
  let accounts = 0
  for (const a of due) {
    if (Date.now() > deadlineMs) break
    const inUse = a.map_opened_at && now.getTime() - Date.parse(a.map_opened_at) < 7 * 86400_000
    const later = new Date(now.getTime() + 3600_000).toISOString()
    // Only while nobody saved the settings meanwhile (that starts over).
    const next = (patch: Record<string, unknown>) => db.from('field_settings').update(patch).eq('user_id', a.user_id).eq('discover_at', a.discover_at)
    try {
      const access = await fieldAccess(a.user_id)
      const s = access.features.map ? await loadFieldSettings(db, a.user_id) : null
      if (!s || !s.auto_geocode || s.geocoder === 'off') { await next({ discover_at: null, discover_from: null }); continue }
      let from: string | null = a.discover_from
      do from = await discoverPage(db, a.user_id, s, from, a.discover_all); while (from && Date.now() < deadlineMs)
      // Not finished: behind the other accounts, from this page on.
      if (from) await next({ discover_at: now.toISOString(), discover_from: from })
      else { accounts++; await next({ discover_at: inUse ? later : null, discover_from: null, discover_all: false }) }
    } catch (e) {
      console.error(`[field-geo] addresses of ${a.user_id} not compared:`, (e as Error)?.message)
      await next({ discover_at: later })
    }
  }
  return { accounts }
}

/** Minutes to wait before the next try after 1, 2 and 3 failed ones. */
const RETRY_MIN = [10, 60, 360]

/** Cron: geocode pending addresses one by one until the deadline. */
export async function runGeocodeSweep(db: DB, deadlineMs: number): Promise<{ done: number; not_found: number; failed: number }> {
  const out = { done: 0, not_found: 0, failed: 0 }
  const { data: rows, error } = await db.rpc('geocode_queue', { p_limit: 40 })
  if (error) console.error('[field-geo] queue failed:', error.message)
  // This account's rows would only stand in the way of the others for now.
  const wait = async (userId: string) => {
    settings.set(userId, null)
    await db.from('geo_locations').update({ retry_at: new Date(Date.now() + 3600_000).toISOString() }).eq('user_id', userId).or(WAITING)
  }
  const settings = new Map<string, (FieldSettings & { key: string | null }) | null>()
  for (const r of (rows || []) as { id: string; user_id: string; address: string | null; attempts: number; look_up_source: string | null }[]) {
    if (Date.now() > deadlineMs - 2500) break
    let s = settings.get(r.user_id)
    if (s === undefined) {
      const access = await fieldAccess(r.user_id).catch(() => null)
      s = access?.features.map ? await loadFieldSettings(db, r.user_id).catch(() => null) : null
      if (s && (!s.auto_geocode || s.geocoder === 'off')) s = null
      settings.set(r.user_id, s)
      if (!s) await wait(r.user_id)
    }
    if (!s) continue
    const now = new Date().toISOString()
    // Only while the row still waits for this address (a pin set meanwhile stays).
    const save = (patch: Record<string, unknown>) => {
      const q = db.from('geo_locations').update({ ...patch, updated_at: now }).eq('id', r.id)
      return r.look_up_source ? q.eq('look_up', r.address) : q.eq('status', 'pending')
    }
    // A customer with a pin keeps it when the new address cannot be found.
    const giveUp = (status: 'not_found' | 'failed', provider?: string | null) => save(r.look_up_source
      ? { look_up: null, look_up_source: null, attempts: 0, retry_at: null, checked_at: now }
      : { status, provider: provider || null, attempts: r.attempts + 1 })
    const addr = normalizeAddress(r.address)
    if (!addr) { await giveUp('not_found'); continue }
    const g = await geocodeAddress(db, r.user_id, addr, s)
    if (g.status === 'busy') { await new Promise(res => setTimeout(res, 1100)); continue }
    if (g.status === 'limit' || g.status === 'no_provider' || g.status === 'refused') { await wait(r.user_id); continue }
    if (g.status === 'ok') {
      out.done++
      await save({ lat: g.hit.lat, lng: g.hit.lng, status: 'ok', provider: g.provider, geocoded_at: now, attempts: 0, retry_at: null, ...(r.look_up_source ? { address: r.address, source: r.look_up_source, accuracy_m: null, look_up: null, look_up_source: null } : {}) })
    } else if (g.status === 'not_found') {
      out.not_found++
      await giveUp('not_found', g.provider)
    } else {
      out.failed++
      if (r.attempts + 1 >= 4) await giveUp('failed', g.provider)
      else await save({ attempts: r.attempts + 1, retry_at: new Date(Date.now() + RETRY_MIN[r.attempts] * 60_000).toISOString() })
    }
  }
  return out
}

// ── Map data ─────────────────────────────────────────────────────────────────

export interface MapPoint {
  contact_id: string; name: string | null; phone: string; lat: number; lng: number; address: string | null; source: string
  lifecycle_stage: string | null; tags: string[]; owner_id: string | null; last_visit_at: string | null; open_visit: { id: string; planned_date: string | null; status: string } | null
}

/** All rows of a query with a fixed order, 1,000 at a time. */
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, max: number): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < max; from += 1000) {
    const rows = (check(await page(from, from + 999)) || []) as T[]
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

/** Every located contact of the account (filters are applied in the browser). */
export async function mapPoints(db: DB, ownerId: string, access: RecordAccess): Promise<{ points: MapPoint[]; pending: number; not_found: number; total_contacts: number }> {
  const contacts = new Map<string, { name: string | null; phone: string; lifecycle_stage: string | null; tags: string[] | null; owner_id: string | null }>()
  const [geo, visits] = await Promise.all([
    everyRow<{ contact_id: string; lat: number; lng: number; address: string | null; source: string }>((a, b) =>
      db.from('geo_locations').select('contact_id, lat, lng, address, source').eq('user_id', ownerId).eq('status', 'ok').not('contact_id', 'is', null).order('id').range(a, b), 20000),
    everyRow<{ contact_id: string; last_visit_at: string | null; open_id: string | null; open_date: string | null; open_status: string }>((a, b) =>
      db.rpc('field_map_visits', { p_user: ownerId }).range(a, b), 50000),
  ])
  await runLimited(chunks(geo.map(g => g.contact_id), 200), 5, async ids => {
    const cs = check(await applyAccess(db.from('contacts').select('id, name, phone, lifecycle_stage, tags, owner_id').eq('user_id', ownerId).in('id', ids), access, 'contact'))
    for (const c of (cs || []) as ({ id: string } & Parameters<typeof contacts.set>[1])[]) contacts.set(c.id, c)
  })
  const visitOf = new Map(visits.map(v => [v.contact_id, v]))
  const points: MapPoint[] = []
  for (const g of geo) {
    const c = contacts.get(g.contact_id)
    if (!c) continue
    const v = visitOf.get(g.contact_id)
    points.push({
      contact_id: g.contact_id, name: c.name, phone: c.phone, lat: g.lat, lng: g.lng, address: g.address, source: g.source,
      lifecycle_stage: c.lifecycle_stage || null, tags: c.tags || [], owner_id: c.owner_id || null,
      last_visit_at: v?.last_visit_at || null, open_visit: v?.open_id ? { id: v.open_id, planned_date: v.open_date, status: v.open_status } : null,
    })
  }
  const [{ count: pending }, { count: notFound }, { count: total }] = await Promise.all([
    db.from('geo_locations').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('status', 'pending'),
    db.from('geo_locations').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).in('status', ['not_found', 'failed']),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
  ])
  return { points, pending: pending || 0, not_found: notFound || 0, total_contacts: total || 0 }
}
