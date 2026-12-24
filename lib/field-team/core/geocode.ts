// Geocoding (roadmap #120) — pure request building and response parsing for
// the providers an account can use. No key needed for Nominatim (OSM, 1
// request per second, identifying User-Agent required); LocationIQ and
// OpenCage use the account's own key.

export type Geocoder = 'nominatim' | 'locationiq' | 'opencage'
export const GEOCODERS: readonly (Geocoder | 'off')[] = ['nominatim', 'locationiq', 'opencage', 'off']

export interface GeoHit { lat: number; lng: number; label: string | null }

/** Address text worth looking up: trimmed, single spaces, 5–300 characters, not just digits. */
export function normalizeAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (s.length < 5 || s.length > 300 || /^[\d\s,.-]+$/.test(s)) return null
  return s
}

/** Cache key for an address (case / spacing / country insensitive to provider). */
export function queryKey(address: string, country: string | null): string {
  return `${(country || '').toLowerCase()}|${address.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`
}

export function requestUrl(provider: Geocoder, address: string, opts: { key?: string | null; country?: string | null; lang?: string; nominatimBase?: string }): string {
  const cc = opts.country ? opts.country.toLowerCase() : null
  if (provider === 'opencage') {
    const u = new URL('https://api.opencagedata.com/geocode/v1/json')
    u.searchParams.set('q', address)
    u.searchParams.set('key', opts.key || '')
    u.searchParams.set('limit', '1')
    u.searchParams.set('no_annotations', '1')
    if (cc) u.searchParams.set('countrycode', cc)
    if (opts.lang) u.searchParams.set('language', opts.lang)
    return u.toString()
  }
  const base = provider === 'locationiq' ? 'https://us1.locationiq.com/v1/search' : `${(opts.nominatimBase || 'https://nominatim.openstreetmap.org').replace(/\/+$/, '')}/search`
  const u = new URL(base)
  if (provider === 'locationiq') u.searchParams.set('key', opts.key || '')
  u.searchParams.set('q', address)
  u.searchParams.set('format', 'json')
  u.searchParams.set('limit', '1')
  if (cc) u.searchParams.set('countrycodes', cc)
  if (opts.lang) u.searchParams.set('accept-language', opts.lang)
  return u.toString()
}

const coord = (v: unknown, lim: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) && Math.abs(n) <= lim ? n : null
}

/** First hit of a provider's JSON answer, or null when nothing was found. */
export function parseResponse(provider: Geocoder, body: unknown): GeoHit | null {
  if (provider === 'opencage') {
    const r = (body as { results?: { geometry?: { lat?: unknown; lng?: unknown }; formatted?: string }[] })?.results?.[0]
    const lat = coord(r?.geometry?.lat, 90), lng = coord(r?.geometry?.lng, 180)
    return lat === null || lng === null ? null : { lat, lng, label: typeof r?.formatted === 'string' ? r.formatted : null }
  }
  const r = Array.isArray(body) ? (body[0] as { lat?: unknown; lon?: unknown; display_name?: string } | undefined) : undefined
  const lat = coord(r?.lat, 90), lng = coord(r?.lon, 180)
  return lat === null || lng === null ? null : { lat, lng, label: typeof r?.display_name === 'string' ? r.display_name : null }
}

/** Point from a WhatsApp shared location ({ latitude, longitude, name, address }). */
export function sharedLocation(loc: unknown): { lat: number; lng: number; address: string | null } | null {
  const l = loc as { latitude?: unknown; longitude?: unknown; name?: unknown; address?: unknown } | null
  const lat = coord(l?.latitude, 90), lng = coord(l?.longitude, 180)
  if (lat === null || lng === null || (lat === 0 && lng === 0)) return null
  const parts = [l?.name, l?.address].filter(v => typeof v === 'string' && v.trim()).map(v => String(v).trim())
  return { lat, lng, address: parts.length ? Array.from(new Set(parts)).join(', ').slice(0, 500) : null }
}

/** Point / address from a commerce order's address JSON ({ text, city, lat, lng }). */
export function orderAddress(a: unknown): { lat: number | null; lng: number | null; address: string | null } | null {
  const o = a as { text?: unknown; city?: unknown; lat?: unknown; lng?: unknown } | null
  if (!o || typeof o !== 'object') return null
  const lat = coord(o.lat, 90), lng = coord(o.lng, 180)
  const text = [o.text, o.city].filter(v => typeof v === 'string' && v.trim()).map(v => String(v).trim()).join(', ')
  if ((lat === null || lng === null) && !normalizeAddress(text)) return null
  return { lat: lat !== null && lng !== null ? lat : null, lng: lat !== null && lng !== null ? lng : null, address: text || null }
}

/** Contact fields that hold an address: the configured one, else common names. */
export const addressKeys = (key: string | null): string[] => (key ? [key] : ['address', 'Address', 'adresse', 'adres', 'العنوان', 'street'])

/** Address from a contact's custom fields. */
export function addressFromFields(fields: unknown, key: string | null): string | null {
  if (!fields || typeof fields !== 'object') return null
  const f = fields as Record<string, unknown>
  for (const k of addressKeys(key)) {
    const v = f[k]
    const s = normalizeAddress(typeof v === 'string' ? v : (v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).filter(x => typeof x === 'string').join(', ') : null))
    if (s) return s
  }
  return null
}

/** Minimum gap between two calls to one provider (ms). Nominatim's policy is 1 per second. */
export const MIN_GAP_MS: Record<Geocoder, number> = { nominatim: 1100, locationiq: 550, opencage: 1100 }
