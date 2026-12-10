// Coupons and loyalty points — pure rules (no imports; unit-tested).

export type CouponDiscountType = 'percent' | 'fixed'

export interface CouponLike {
  code: string
  discount_type: CouponDiscountType
  discount_value: number
  min_order?: number | null
  max_redemptions?: number | null
  per_customer_limit?: number | null
  redemptions_count?: number | null
  starts_at?: string | null
  expires_at?: string | null
  is_active?: boolean | null
  phone?: string | null
}

export type CouponCheck =
  | { ok: true; discount: number }
  | { ok: false; reason: 'inactive' | 'not_started' | 'expired' | 'used_up' | 'customer_limit' | 'min_order' | 'not_yours' }

/** Normalised coupon code: upper case, letters/digits/-/_ only, 3–32 chars (null when unusable). */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.trim().toUpperCase().replace(/\s+/g, '')
  return /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(c) ? c : null
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Whether `coupon` can be used now for an order of `orderAmount` by the
 * customer `phone` who used it `customerUses` times before; with the discount.
 */
export function checkCoupon(coupon: CouponLike, p: { orderAmount: number; phone?: string | null; customerUses?: number; now?: Date }): CouponCheck {
  const now = p.now || new Date()
  if (coupon.is_active === false) return { ok: false, reason: 'inactive' }
  if (coupon.starts_at && new Date(coupon.starts_at).getTime() > now.getTime()) return { ok: false, reason: 'not_started' }
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < now.getTime()) return { ok: false, reason: 'expired' }
  if (coupon.max_redemptions != null && (coupon.redemptions_count || 0) >= coupon.max_redemptions) return { ok: false, reason: 'used_up' }
  if (coupon.phone && p.phone && digits(coupon.phone) !== digits(p.phone)) return { ok: false, reason: 'not_yours' }
  if (coupon.per_customer_limit != null && (p.customerUses || 0) >= coupon.per_customer_limit) return { ok: false, reason: 'customer_limit' }
  const amount = Math.max(0, Number(p.orderAmount) || 0)
  if (coupon.min_order && amount < coupon.min_order) return { ok: false, reason: 'min_order' }
  const value = Math.max(0, Number(coupon.discount_value) || 0)
  const discount = coupon.discount_type === 'percent' ? amount * Math.min(100, value) / 100 : value
  return { ok: true, discount: round2(Math.min(discount, amount)) }
}

export const digits = (s: unknown): string => String(s ?? '').replace(/\D/g, '')

/** Points earned for an order: floor(amount × pointsPerUnit); 0 below the minimum order. */
export function pointsForPurchase(amount: number, rules: { points_per_unit: number; min_order?: number }): number {
  const a = Number(amount) || 0
  if (a <= 0) return 0
  if (rules.min_order && a < rules.min_order) return 0
  const rate = Math.max(0, Number(rules.points_per_unit) || 0)
  return Math.floor(a * rate + 1e-9)
}

// ── WhatsApp keywords ───────────────────────────────────────────────────────
// A customer can message the business: "points" / "نقاط" / "رصيد" → balance;
// "rewards" / "مكافآت" → the reward list; "redeem 2" / "استبدال 2" → redeem the
// second reward. Only an exact keyword (optionally with a number) counts — a
// normal sentence that happens to contain the word is left to the bots.

export type LoyaltyCommand = { kind: 'balance' } | { kind: 'rewards' } | { kind: 'redeem'; index: number } | { kind: 'referral' }

const BALANCE = ['points', 'point', 'balance', 'my points', 'نقاط', 'نقاطي', 'رصيد', 'رصيدي', 'puan', 'puanım', 'puanim', 'bakiye', 'solde', 'mes points', 'points fidélité']
const REWARDS = ['rewards', 'reward', 'مكافآت', 'مكافات', 'المكافآت', 'الجوائز', 'ödüller', 'odul', 'ödül', 'récompenses', 'recompenses', 'cadeaux']
const REDEEM = ['redeem', 'استبدال', 'استبدل', 'kullan', 'échanger', 'echanger']
const REFERRAL = ['referral', 'invite', 'refer', 'دعوة', 'إحالة', 'احالة', 'رابط الدعوة', 'davet', 'parrainage']

const AR_DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' }

export function parseLoyaltyCommand(text: unknown, extra: { balance?: string[] } = {}): LoyaltyCommand | null {
  if (typeof text !== 'string') return null
  const t = text.trim().toLowerCase().replace(/[٠-٩]/g, d => AR_DIGITS[d]).replace(/[!?.؟،,]+$/g, '').replace(/\s+/g, ' ')
  if (!t || t.length > 40) return null
  const balanceWords = [...BALANCE, ...(extra.balance || []).map(w => w.trim().toLowerCase()).filter(Boolean)]
  if (balanceWords.includes(t)) return { kind: 'balance' }
  if (REWARDS.includes(t)) return { kind: 'rewards' }
  if (REFERRAL.includes(t)) return { kind: 'referral' }
  const m = t.match(/^(\S+)\s*#?(\d{1,2})$/)
  if (m && REDEEM.includes(m[1])) return { kind: 'redeem', index: Number(m[2]) }
  return null
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Uniform random float in [0, 1) from the platform CSPRNG (Node 20+ / browsers). */
function secureRandom(): number {
  const a = new Uint32Array(1)
  globalThis.crypto.getRandomValues(a)
  return a[0] / 2 ** 32
}

/** Random code of `len` characters without look-alikes (no 0/O/1/I). */
export function randomCode(len: number, rnd: () => number = secureRandom): string {
  let s = ''
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[Math.floor(rnd() * CODE_ALPHABET.length) % CODE_ALPHABET.length]
  return s
}

/** Random personal code, e.g. for a reward coupon: PREFIX-XXXXXX. */
export function randomCouponCode(prefix: string, rnd: () => number = secureRandom): string {
  const s = randomCode(6, rnd)
  const p = (prefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)
  return p ? `${p}-${s}` : s
}
