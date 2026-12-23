// Validation of zone / price list / subscription bodies (pure).
import { isCurrency, ZONE_KINDS, INTERVAL_UNITS } from './constants'
import { isLatLng, parsePolygon } from './geo'
import { parseDay } from './schedule'

type Result = { ok: true; values: Record<string, unknown> } | { ok: false; error: string; field: string }
const n = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v))
const UUID = /^[0-9a-f-]{36}$/i

export function validateZone(b: Record<string, any>, baseCurrency: string): Result {
  const name = String(b.name || '').trim().slice(0, 120)
  if (!name) return { ok: false, error: 'Name is required', field: 'name' }
  const kind = String(b.kind || '')
  if (!(ZONE_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'Choose a zone type', field: 'kind' }
  const v: Record<string, unknown> = { name, kind, is_active: b.is_active !== false, sort_order: Math.floor(Number(b.sort_order) || 0) }
  const fee = n(b.fee)
  if (fee === null || !(fee >= 0)) return { ok: false, error: 'Enter the delivery fee (0 for free)', field: 'fee' }
  v.fee = fee
  for (const f of ['free_over', 'min_order'] as const) {
    const x = n(b[f])
    if (x !== null && !(x >= 0)) return { ok: false, error: 'Invalid amount', field: f }
    v[f] = x
  }
  const cur = String(b.currency || baseCurrency).toUpperCase()
  if (!isCurrency(cur)) return { ok: false, error: 'Unsupported currency', field: 'currency' }
  v.currency = cur
  v.radius_km = null; v.center_lat = null; v.center_lng = null; v.polygon = null; v.cities = []
  if (kind === 'radius') {
    const r = n(b.radius_km)
    if (r === null || !(r > 0 && r <= 1000)) return { ok: false, error: 'Radius must be between 0 and 1000 km', field: 'radius_km' }
    v.radius_km = r
    if (b.center_lat !== '' && b.center_lat !== null && b.center_lat !== undefined) {
      const lat = Number(b.center_lat); const lng = Number(b.center_lng)
      if (!isLatLng(lat, lng)) return { ok: false, error: 'Invalid centre', field: 'center_lat' }
      v.center_lat = lat; v.center_lng = lng
    }
  } else if (kind === 'polygon') {
    const poly = parsePolygon(typeof b.polygon === 'string' ? safeJson(b.polygon) : b.polygon)
    if (!poly || poly.length > 500) return { ok: false, error: 'Draw at least 3 points (up to 500)', field: 'polygon' }
    v.polygon = poly
  } else {
    const cities = (Array.isArray(b.cities) ? b.cities : String(b.cities || '').split(/[,\n،]/))
      .map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 200).map((c: string) => c.slice(0, 80))
    if (!cities.length) return { ok: false, error: 'Add at least one city', field: 'cities' }
    v.cities = cities
  }
  return { ok: true, values: v }
}

function safeJson(s: string): unknown { try { return JSON.parse(s) } catch { return null } }

export function validatePriceList(b: Record<string, any>): Result {
  const name = String(b.name || '').trim().slice(0, 120)
  if (!name) return { ok: false, error: 'Name is required', field: 'name' }
  const pct = n(b.discount_pct) ?? 0
  if (!(pct >= 0 && pct <= 100)) return { ok: false, error: 'Discount must be between 0 and 100', field: 'discount_pct' }
  const minQ = Math.floor(n(b.min_quantity) ?? 1)
  if (!(minQ >= 1 && minQ <= 100000)) return { ok: false, error: 'Invalid minimum quantity', field: 'min_quantity' }
  const type = String(b.customer_type || 'retail').trim().toLowerCase().slice(0, 40) || 'retail'
  return { ok: true, values: { name, discount_pct: pct, min_quantity: minQ, customer_type: type, is_active: b.is_active !== false } }
}

export interface FixedPrices { items: { product_id: string; price: number }[]; removed: string[] }

/** Fixed prices of a price list: `items` are set, `removed_items` (product ids) are deleted, the others stay. */
export function validateFixedPrices(b: Record<string, any>): ({ ok: true } & FixedPrices) | { ok: false; error: string; field: string } {
  const raw = Array.isArray(b.items) ? b.items : []
  const gone = Array.isArray(b.removed_items) ? b.removed_items : []
  if (raw.length > 2000 || gone.length > 2000) return { ok: false, error: 'Save at most 2,000 fixed prices at a time', field: 'items' }
  const items = new Map<string, number>()
  for (const i of raw) {
    const price = n(i?.price)
    if (!UUID.test(String(i?.product_id)) || price === null || !(price >= 0 && price < 1e11)) return { ok: false, error: 'Enter a price for every product', field: 'items' }
    items.set(i.product_id, price)
  }
  return { ok: true, items: [...items].map(([product_id, price]) => ({ product_id, price })), removed: gone.filter((id: unknown) => UUID.test(String(id)) && !items.has(String(id))) }
}

export function validateSubscription(b: Record<string, any>, today: string): Result {
  const phone = String(b.customer_phone || '').replace(/\D/g, '')
  if (phone.length < 7 || phone.length > 15) return { ok: false, error: 'Enter the customer phone number with the country code', field: 'customer_phone' }
  const items = (Array.isArray(b.items) ? b.items : []).map((i: any) => ({ product_id: String(i?.product_id || ''), quantity: Math.floor(Number(i?.quantity) || 0) }))
    .filter((i: { product_id: string; quantity: number }) => UUID.test(i.product_id) && i.quantity >= 1 && i.quantity <= 10000)
  if (!items.length || items.length > 50) return { ok: false, error: 'Add at least one product', field: 'items' }
  const unit = String(b.interval_unit || 'month')
  if (!(INTERVAL_UNITS as readonly string[]).includes(unit)) return { ok: false, error: 'Invalid interval', field: 'interval_unit' }
  const count = Math.floor(Number(b.interval_count) || 1)
  if (!(count >= 1 && count <= 365)) return { ok: false, error: 'Invalid interval', field: 'interval_count' }
  if (!parseDay(b.next_run_on) || String(b.next_run_on) < today) return { ok: false, error: 'Choose the next delivery date (today or later)', field: 'next_run_on' }
  const remind = Math.floor(Number(b.remind_days_before ?? 1))
  if (!(remind >= 0 && remind <= 30)) return { ok: false, error: 'Reminder must be 0 to 30 days before', field: 'remind_days_before' }
  return {
    ok: true,
    values: {
      customer_phone: phone, customer_name: String(b.customer_name || '').trim().slice(0, 200) || null, items,
      interval_unit: unit, interval_count: count, next_run_on: b.next_run_on, remind_days_before: remind,
      auto_create_order: b.auto_create_order !== false, notes: String(b.notes || '').trim().slice(0, 1000) || null,
      language: ['ar', 'en', 'fr', 'tr'].includes(b.language) ? b.language : 'ar',
      address: b.address && typeof b.address === 'object' ? { text: String(b.address.text || '').slice(0, 500) || null, city: String(b.address.city || '').slice(0, 120) || null } : null,
    },
  }
}
