// Affiliate program (#116) — pure business rules, no database / network.
// Shared by the server (lib/platform-growth/affiliates/server.ts) and the unit
// tests; the dashboard imports only types from here.
export const PAYOUT_METHODS = ['bank_transfer', 'paypal', 'wise', 'other'] as const
export type PayoutMethod = (typeof PAYOUT_METHODS)[number]

export interface Tier { min_paid: number; rate_pct: number }

export interface ProgramSettings {
  enabled: boolean
  /** How long the first-touch cookie lasts (days). */
  cookie_days: number
  /** Commission on each paid invoice, percent. */
  base_rate_pct: number
  /** Months from a referred account's first payment that earn a commission; -1 = for as long as they pay. */
  recurring_months: number
  /** Higher rate once the affiliate has `min_paid` paying referred accounts. */
  tiers: Tier[]
  /** Refund window: a commission becomes available this many days after the payment. */
  hold_days: number
  /** Smallest payout an affiliate can request (per currency). */
  min_payout: number
  payout_methods: PayoutMethod[]
}

export const DEFAULT_SETTINGS: ProgramSettings = {
  enabled: false,
  cookie_days: 60,
  base_rate_pct: 20,
  recurring_months: 12,
  tiers: [{ min_paid: 10, rate_pct: 25 }, { min_paid: 50, rate_pct: 30 }],
  hold_days: 30,
  min_payout: 50,
  payout_methods: ['bank_transfer', 'paypal', 'wise'],
}

const num = (v: unknown, def: number, min: number, max: number, int = false): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return def
  const c = Math.min(max, Math.max(min, n))
  return int ? Math.round(c) : Math.round(c * 100) / 100
}

/** Cleans a stored / posted settings object; unknown or invalid values fall back to the defaults. */
export function sanitizeSettings(raw: unknown): ProgramSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const recurringRaw = num(r.recurring_months, d.recurring_months, -1, 120, true)
  const tiers = Array.isArray(r.tiers)
    ? (r.tiers as unknown[]).map(t => {
        const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
        return { min_paid: num(o.min_paid, 0, 0, 100000, true), rate_pct: num(o.rate_pct, 0, 0, 90) }
      }).filter(t => t.min_paid > 0 && t.rate_pct > 0)
    : d.tiers
  // One rate per threshold, ascending.
  const byMin = new Map<number, number>()
  for (const t of tiers) byMin.set(t.min_paid, t.rate_pct)
  const methods = Array.isArray(r.payout_methods)
    ? (r.payout_methods as unknown[]).filter((m): m is PayoutMethod => (PAYOUT_METHODS as readonly string[]).includes(String(m)))
    : d.payout_methods
  return {
    enabled: r.enabled === true,
    cookie_days: num(r.cookie_days, d.cookie_days, 1, 365, true),
    base_rate_pct: num(r.base_rate_pct, d.base_rate_pct, 0, 90),
    recurring_months: recurringRaw === 0 ? 1 : recurringRaw,
    tiers: [...byMin.entries()].sort((a, b) => a[0] - b[0]).slice(0, 10).map(([min_paid, rate_pct]) => ({ min_paid, rate_pct })),
    hold_days: num(r.hold_days, d.hold_days, 0, 180, true),
    min_payout: num(r.min_payout, d.min_payout, 0, 100000),
    payout_methods: methods.length ? [...new Set(methods)] : ['bank_transfer'],
  }
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/** Rate for the affiliate's next commission: override › highest tier reached › base rate. */
export function rateFor(s: ProgramSettings, paidReferrals: number, overridePct: number | null | undefined): number {
  if (overridePct !== null && overridePct !== undefined && Number.isFinite(Number(overridePct))) return Number(overridePct)
  let rate = s.base_rate_pct
  for (const t of s.tiers) if (paidReferrals >= t.min_paid && t.rate_pct > rate) rate = t.rate_pct
  return rate
}

/** Whether the n-th month (1-based, from the first payment) of a referred account still earns a commission. */
export function earnsForPeriod(s: ProgramSettings, periodIndex: number): boolean {
  if (periodIndex < 1) return false
  return s.recurring_months < 0 || periodIndex <= s.recurring_months
}

const DAY = 86400_000

/** `at` moved by whole calendar months, at the end of a shorter month when needed (Jan 31 → Feb 28). */
function plusMonths(at: number, months: number): number {
  const d = new Date(at)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate()
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds())
}

/**
 * Month of the customer relation a payment falls in: 1 = the month that starts with the
 * first payment. A renewal may arrive up to a day early and still counts for its month.
 */
export function monthNumber(firstPaidAt: number, at: number): number {
  let n = 1
  while (n < 1200 && plusMonths(firstPaidAt, n) <= at + DAY) n++
  return n
}

/** Months a payment covers: 12 for a yearly one, 1 for a monthly one or the rest of a month after a plan change. */
export function coveredMonths(lines: { amount?: number | null; period?: { start?: number | null; end?: number | null } | null }[]): number {
  let months = 1
  for (const l of lines) {
    if (!(Number(l.amount) > 0) || !l.period?.start || !l.period.end) continue
    months = Math.max(months, Math.round((l.period.end - l.period.start) / 86400 / 30.4375))
  }
  return months
}

/** The share (0–1) of a payment that lies inside the months that earn a commission. */
export function earningShare(s: ProgramSettings, month: number, covered: number): number {
  if (!earnsForPeriod(s, month)) return 0
  if (s.recurring_months < 0 || covered <= 1) return 1
  return Math.min(covered, s.recurring_months - month + 1) / covered
}

export function commissionAmount(gross: number, ratePct: number): number {
  return round2(Math.max(0, gross) * Math.max(0, ratePct) / 100)
}

/**
 * Cumulative amount of a commission to reverse after a refund / dispute.
 * Refund: proportional to the refunded share of the charge (Stripe's
 * amount_refunded is cumulative, so replays give the same result). Dispute:
 * the whole commission. Never less than what was already reversed.
 */
export function reversalTotal(p: {
  kind: 'refund' | 'dispute'; commission: number; alreadyReversed: number; chargeAmount: number; amountRefunded: number
}): number {
  const c = round2(p.commission)
  let target = c
  if (p.kind === 'refund') {
    const share = p.chargeAmount > 0 ? Math.min(1, Math.max(0, p.amountRefunded / p.chargeAmount)) : 1
    target = round2(c * share)
  }
  return Math.min(c, Math.max(round2(p.alreadyReversed), target))
}

// ── Codes ─────────────────────────────────────────────────────────────────────
export const CODE_RE = /^[A-Z0-9-]{3,32}$/

export function normalizeCode(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : ''
  return CODE_RE.test(s) ? s : null
}

// ── Fraud checks ─────────────────────────────────────────────────────────────
export type FraudFlag = 'self_referral' | 'same_email' | 'same_ip' | 'same_device' | 'ip_burst' | 'same_card' | 'own_card'

/** Address with case, "+tag" and (Gmail) dots removed, so variants of one mailbox compare equal. */
export function canonicalEmail(e: unknown): string {
  const s = typeof e === 'string' ? e.trim().toLowerCase() : ''
  const at = s.lastIndexOf('@')
  if (at < 1) return s
  let local = s.slice(0, at).split('+')[0]
  let domain = s.slice(at + 1)
  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return `${local}@${domain}`
}

/** Warnings an admin has not looked at yet; reviewed ones never start a second review. */
export function unreviewedFlags(flags: Iterable<string>, reviewed: readonly string[] | null | undefined): string[] {
  return [...flags].filter(f => !(reviewed || []).includes(f))
}

export const IP_BURST_LIMIT = 3

/** Flags for a new signup attributed to an affiliate. */
export function signupFraudFlags(p: {
  affiliate: { user_id: string; email?: string | null; signup_ip_hash?: string | null; signup_device_hash?: string | null }
  user: { id: string; email?: string | null }
  ipHash?: string | null
  deviceHash?: string | null
  /** Signups of this affiliate from the same IP hash in the last 24 h (before this one). */
  recentSameIp: number
}): FraudFlag[] {
  const f = new Set<FraudFlag>()
  if (p.affiliate.user_id === p.user.id) f.add('self_referral')
  if (p.affiliate.email && p.user.email && canonicalEmail(p.affiliate.email) === canonicalEmail(p.user.email)) f.add('same_email')
  if (p.ipHash && p.affiliate.signup_ip_hash && p.ipHash === p.affiliate.signup_ip_hash) f.add('same_ip')
  if (p.deviceHash && p.affiliate.signup_device_hash && p.deviceHash === p.affiliate.signup_device_hash) f.add('same_device')
  if (p.ipHash && p.recentSameIp + 1 >= IP_BURST_LIMIT) f.add('ip_burst')
  return [...f]
}

/** Flags for a card used to pay a referred account. */
export function cardFraudFlags(fingerprint: string | null | undefined, otherReferralCards: string[], affiliateOwnCards: string[]): FraudFlag[] {
  if (!fingerprint) return []
  const f: FraudFlag[] = []
  if (affiliateOwnCards.includes(fingerprint)) f.push('own_card')
  if (otherReferralCards.includes(fingerprint)) f.push('same_card')
  return f
}

// ── Balances ──────────────────────────────────────────────────────────────────
export interface CommissionRow { amount: number | string; reversed_amount?: number | string | null; currency: string; status: string; available_at: string }
export interface PayoutRow { amount: number | string; currency: string; status: string }

export interface Balance {
  currency: string
  /** Inside the refund hold. */
  pending: number
  /** Waiting for an admin review (fraud checks). */
  on_hold: number
  /** Earned and out of the hold, minus payouts requested, approved or paid. Can be negative after a late refund. */
  available: number
  /** Payouts requested or approved, not paid yet. */
  requested: number
  paid: number
  /** Everything earned that was not reversed. */
  lifetime: number
}

export function balances(commissions: CommissionRow[], payouts: PayoutRow[], now = Date.now()): Balance[] {
  const by = new Map<string, Balance & { earned: number }>()
  const get = (cur: string) => {
    const c = (cur || 'USD').toUpperCase()
    if (!by.has(c)) by.set(c, { currency: c, pending: 0, on_hold: 0, available: 0, requested: 0, paid: 0, lifetime: 0, earned: 0 })
    return by.get(c)!
  }
  for (const c of commissions) {
    const b = get(c.currency)
    const net = Math.max(0, Number(c.amount) - Number(c.reversed_amount || 0))
    if (c.status === 'reversed' || net <= 0) continue
    b.lifetime += net
    if (c.status === 'flagged') b.on_hold += net
    else if (c.status === 'approved' || (c.status === 'pending' && Date.parse(c.available_at) <= now)) b.earned += net
    else if (c.status === 'pending') b.pending += net
  }
  for (const p of payouts) {
    const b = get(p.currency)
    if (p.status === 'paid') b.paid += Number(p.amount)
    else if (p.status === 'requested' || p.status === 'approved') b.requested += Number(p.amount)
  }
  return [...by.values()].map(({ earned, ...b }) => ({
    ...b,
    pending: round2(b.pending), on_hold: round2(b.on_hold), requested: round2(b.requested), paid: round2(b.paid), lifetime: round2(b.lifetime),
    available: round2(earned - b.requested - b.paid),
  })).sort((a, b) => b.lifetime - a.lifetime || a.currency.localeCompare(b.currency))
}

export type PayoutProblem = 'invalid_amount' | 'below_minimum' | 'over_balance' | 'open_request' | 'not_approved' | 'program_off' | 'no_payout_details'

export function payoutProblem(p: {
  amount: number; available: number; minPayout: number; hasOpenRequest: boolean; approved: boolean; programEnabled: boolean; hasDetails: boolean
}): PayoutProblem | null {
  if (!p.programEnabled) return 'program_off'
  if (!p.approved) return 'not_approved'
  if (!p.hasDetails) return 'no_payout_details'
  if (p.hasOpenRequest) return 'open_request'
  if (!Number.isFinite(p.amount) || p.amount <= 0 || round2(p.amount) !== p.amount) return 'invalid_amount'
  if (p.amount < p.minPayout) return 'below_minimum'
  if (p.amount > round2(p.available)) return 'over_balance'
  return null
}

/** "s***@e***.com" — enough for an affiliate to recognise a signup, never the full address. */
export function maskEmail(e: unknown): string {
  const s = typeof e === 'string' ? e.trim() : ''
  const at = s.lastIndexOf('@')
  if (at < 1) return '***'
  const local = s.slice(0, at), domain = s.slice(at + 1)
  const dot = domain.lastIndexOf('.')
  const host = dot > 0 ? domain.slice(0, dot) : domain
  const tld = dot > 0 ? domain.slice(dot) : ''
  return `${local[0]}***@${host[0] || ''}***${tld}`
}

/** "••••1234" of a stored payout detail (IBAN, e-mail…) for display. */
export function maskDetail(s: string | null | undefined): string {
  const v = String(s || '').trim()
  if (!v) return ''
  return `••••${v.replace(/\s+/g, '').slice(-4)}`
}

/** Allowed landing paths of /a/<code>?to=… (same-site only). */
export const LANDING_PATHS = ['/', '/pricing', '/features', '/integrations', '/auth/register', '/affiliates'] as const
export function landingPath(v: unknown): string {
  const s = typeof v === 'string' ? v : ''
  return (LANDING_PATHS as readonly string[]).includes(s) ? s : '/'
}
