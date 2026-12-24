// Delivery zones: which zone a delivery address falls in, and its fee.
// Zones are matched in sort order; the first match wins. Pure functions.

export interface LatLng { lat: number; lng: number }

export interface ZoneLike {
  id: string
  name?: string
  kind: 'radius' | 'polygon' | 'city'
  radius_km?: number | string | null
  center_lat?: number | null
  center_lng?: number | null
  polygon?: unknown
  cities?: string[] | null
  fee?: number | string | null
  free_over?: number | string | null
  min_order?: number | string | null
  sort_order?: number | null
  is_active?: boolean | null
}

export interface AddressLike { lat?: number | null; lng?: number | null; city?: string | null; text?: string | null }

const R_KM = 6371.0088
const rad = (d: number) => (d * Math.PI) / 180

export const isLatLng = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) &&
  Math.abs(lat) <= 90 && Math.abs(lng) <= 180

/** A location typed in two fields: both empty = none, `wrong` = the field that is missing or not a coordinate. */
export function readLatLng(lat: unknown, lng: unknown): { lat: number | null; lng: number | null; wrong?: 'lat' | 'lng' } {
  const read = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : Number(v))
  const at = { lat: read(lat), lng: read(lng) }
  if (at.lat === null && at.lng === null) return at
  if (at.lat === null || !isLatLng(at.lat, 0)) return { ...at, wrong: 'lat' }
  if (at.lng === null || !isLatLng(0, at.lng)) return { ...at, wrong: 'lng' }
  return at
}

/** Great-circle distance in km. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** [[lat, lng], …] with at least 3 valid points, or null. */
export function parsePolygon(raw: unknown): [number, number][] | null {
  if (!Array.isArray(raw)) return null
  const pts: [number, number][] = []
  for (const p of raw) {
    if (Array.isArray(p) && isLatLng(Number(p[0]), Number(p[1]))) pts.push([Number(p[0]), Number(p[1])])
    else if (p && typeof p === 'object' && isLatLng(Number((p as LatLng).lat), Number((p as LatLng).lng))) pts.push([Number((p as LatLng).lat), Number((p as LatLng).lng)])
    else return null
  }
  return pts.length >= 3 ? pts : null
}

/** Ray casting (lng = x, lat = y). Points on an edge may fall either way. */
export function pointInPolygon(pt: LatLng, polygon: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i]
    const [yj, xj] = polygon[j]
    const crosses = (yi > pt.lat) !== (yj > pt.lat) && pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi
    if (crosses) inside = !inside
  }
  return inside
}

/** Lower-case, no diacritics / tatweel / Arabic letter variants, single spaces — "Al-Riyāḍ" ≈ "al riyad". */
export function normalizeCity(s: unknown): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/^(al|el)\s/, '')
    .replace(/^ال/, '')
    .trim()
}

/** The first active zone (by sort_order) that contains the address, or null. */
export function matchZone<Z extends ZoneLike>(zones: Z[], address: AddressLike, store?: Partial<LatLng> | null): Z | null {
  const sorted = [...zones].filter(z => z.is_active !== false).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  const hasPoint = isLatLng(address.lat, address.lng)
  const pt = hasPoint ? { lat: Number(address.lat), lng: Number(address.lng) } : null
  const city = normalizeCity(address.city)
  const text = normalizeCity(address.text)
  for (const z of sorted) {
    if (z.kind === 'radius' && pt) {
      const cLat = z.center_lat ?? store?.lat
      const cLng = z.center_lng ?? store?.lng
      const r = Number(z.radius_km)
      if (isLatLng(cLat, cLng) && r > 0 && haversineKm(pt, { lat: Number(cLat), lng: Number(cLng) }) <= r) return z
    } else if (z.kind === 'polygon' && pt) {
      const poly = parsePolygon(z.polygon)
      if (poly && pointInPolygon(pt, poly)) return z
    } else if (z.kind === 'city') {
      const names = (z.cities || []).map(normalizeCity).filter(Boolean)
      if (city && names.includes(city)) return z
      // A free-text address ("12 Tahrir St, Giza") mentions the city as a word.
      if (!city && text && names.some(n => (' ' + text + ' ').includes(' ' + n + ' '))) return z
    }
  }
  return null
}

export interface FeeResult { fee: number; belowMinimum: boolean; freeDelivery: boolean }

/** Delivery fee of a zone for an order subtotal: free above `free_over`; flags orders below `min_order`. */
export function zoneFee(zone: ZoneLike, subtotal: number): FeeResult {
  const fee = Math.max(0, Number(zone.fee) || 0)
  const freeOver = zone.free_over === null || zone.free_over === undefined || zone.free_over === '' ? null : Number(zone.free_over)
  const minOrder = zone.min_order === null || zone.min_order === undefined || zone.min_order === '' ? null : Number(zone.min_order)
  const freeDelivery = freeOver !== null && Number.isFinite(freeOver) && subtotal >= freeOver
  return {
    fee: freeDelivery ? 0 : fee,
    freeDelivery,
    belowMinimum: minOrder !== null && Number.isFinite(minOrder) && subtotal < minOrder,
  }
}

/** Google Maps link for a shared location (sent to couriers / shown in the dashboard). */
export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
