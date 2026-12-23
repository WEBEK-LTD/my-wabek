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

const latinDigits = (s: string): string => s.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15))

/** WhatsApp's id of a customer who hides their number, a group, or the id of another channel: its digits would be a stranger's number. */
const NO_NUMBER = /@(?!s\.whatsapp\.net$)|^(?:x-[a-z]{2,3}|anon)-/i

/** The digits of a phone number; '' when `s` is not one. */
export const digits = (s: unknown): string => {
  const v = String(s ?? '').trim()
  return NO_NUMBER.test(v) ? '' : latinDigits(v).replace(/\D/g, '')
}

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

/** What is compared: أ or ا, ة or ه, ٣ or 3, with or without tashkeel and a question mark are the same word. */
const plain = (s: string): string => latinDigits(s).normalize('NFKC').toLowerCase()
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/\s+/g, ' ').trim().replace(/[!?.؟،, ]+$/, '')

const words = (...list: string[]) => list.map(plain)
const BALANCE = words('points', 'point', 'balance', 'my points', 'نقاط', 'نقاطي', 'رصيد', 'رصيدي', 'puan', 'puanım', 'puanim', 'bakiye', 'solde', 'mes points', 'points fidélité')
const REWARDS = words('rewards', 'reward', 'مكافآت', 'المكافآت', 'الجوائز', 'ödüller', 'odul', 'ödül', 'récompenses', 'recompenses', 'cadeaux')
const REDEEM = words('redeem', 'استبدال', 'استبدل', 'kullan', 'échanger', 'echanger')
const REFERRAL = words('referral', 'invite', 'refer', 'دعوة', 'إحالة', 'رابط الدعوة', 'davet', 'parrainage')

export const MAX_COMMAND = 40

/** The command a message is, or null. `extra`: the account's own words, which mean the same as "balance". */
export function parseLoyaltyCommand(text: unknown, extra: { balance?: string[] } = {}): LoyaltyCommand | null {
  if (typeof text !== 'string') return null
  const t = plain(text)
  if (!t || t.length > MAX_COMMAND) return null
  if (BALANCE.includes(t) || words(...(extra.balance || [])).includes(t)) return { kind: 'balance' }
  if (REWARDS.includes(t)) return { kind: 'rewards' }
  if (REFERRAL.includes(t)) return { kind: 'referral' }
  const m = t.match(/^(\S+)\s*#?(\d{1,2})$/)
  if (m && REDEEM.includes(m[1])) return { kind: 'redeem', index: Number(m[2]) }
  return null
}

type Lang = 'en' | 'ar' | 'fr' | 'tr'
/** Which languages the built-in words belong to; "points" is English and French. */
const WORD_LANGS: Record<Lang, string[]> = {
  en: words('points', 'point', 'balance', 'my points', 'rewards', 'reward', 'redeem', 'referral', 'invite', 'refer'),
  fr: words('points', 'point', 'solde', 'mes points', 'points fidélité', 'récompenses', 'recompenses', 'cadeaux', 'échanger', 'echanger', 'parrainage'),
  tr: words('puan', 'puanım', 'puanim', 'bakiye', 'ödüller', 'odul', 'ödül', 'kullan', 'davet'),
  ar: [],
}

/** Language to answer a keyword in: the customer's own when the word exists in it, else the word's. An account's own word says nothing about it. */
export function commandLang(text: string, customer: Lang): Lang {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar'
  const t = plain(text)
  const word = t.replace(/\s*#?\d{1,2}$/, '')
  const langs = (Object.keys(WORD_LANGS) as Lang[]).filter(l => WORD_LANGS[l].includes(t) || WORD_LANGS[l].includes(word))
  return !langs.length || langs.includes(customer) ? customer : langs[0]
}

/** An order number WABEK made up because none was entered: never shown. */
export const madeUpRef = (id: string): string => `none:${id}`
const MADE_UP = /^(?:none:|manual:\d{13}$)/

/** A points entry as people see it, without WABEK's own references. */
export function shownEntry<T extends { order_ref?: string | null; note?: string | null }>(row: T): T {
  return {
    ...row,
    ...(row.order_ref && MADE_UP.test(row.order_ref) && { order_ref: null }),
    ...(row.note && /^referral:[0-9a-f-]{36}$/.test(row.note) && { note: null }),
  }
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
