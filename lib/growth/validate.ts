// Request body validation for coupons and rewards (dashboard + API).
import { normalizeCode } from './core/loyalty-core'

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export function couponFields(b: Record<string, unknown>) {
  const code = normalizeCode(b.code)
  if (!code) return { error: 'Code must be 3–32 letters, digits, - or _', code: 'coupon_code_invalid' } as const
  const type = b.discount_type === 'fixed' ? 'fixed' : 'percent'
  const value = Number(b.discount_value)
  if (!Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 100)) return { error: 'Enter a valid discount', code: 'invalid_value' } as const
  const maxR = num(b.max_redemptions), perC = num(b.per_customer_limit), minO = num(b.min_order)
  const intOrNull = (n: number | null) => (n === null || !Number.isFinite(n) || n <= 0 ? null : Math.floor(n))
  const starts = iso(b.starts_at), expires = iso(b.expires_at)
  if (starts && expires && expires <= starts) return { error: 'The end date must be after the start date', code: 'invalid_dates' } as const
  return {
    code,
    description: typeof b.description === 'string' ? b.description.trim().slice(0, 300) || null : null,
    discount_type: type,
    discount_value: Math.round(value * 100) / 100,
    currency: typeof b.currency === 'string' && /^[A-Z]{3}$/.test(b.currency) ? b.currency : null,
    min_order: minO !== null && Number.isFinite(minO) && minO > 0 ? Math.round(minO * 100) / 100 : 0,
    max_redemptions: intOrNull(maxR),
    per_customer_limit: intOrNull(perC),
    starts_at: starts,
    expires_at: expires,
    is_active: typeof b.is_active === 'boolean' ? b.is_active : true,
  }
}

export function rewardFields(b: Record<string, unknown>) {
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : ''
  if (!name) return { error: 'Name is required', code: 'invalid_name' } as const
  const cost = Math.floor(Number(b.points_cost))
  if (!Number.isFinite(cost) || cost < 1 || cost > 1e7) return { error: 'Points must be at least 1', code: 'invalid_points' } as const
  const type = b.discount_type === 'percent' ? 'percent' : 'fixed'
  const value = Number(b.discount_value)
  if (!Number.isFinite(value) || value <= 0 || (type === 'percent' && value > 100)) return { error: 'Enter a valid discount', code: 'invalid_value' } as const
  const days = Math.floor(Number(b.valid_days) || 30)
  return {
    name, description: typeof b.description === 'string' ? b.description.trim().slice(0, 300) || null : null,
    points_cost: cost, discount_type: type, discount_value: Math.round(value * 100) / 100,
    valid_days: Math.min(365, Math.max(1, days)), is_active: typeof b.is_active === 'boolean' ? b.is_active : true,
  }
}
