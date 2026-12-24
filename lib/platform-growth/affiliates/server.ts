// Affiliate program (#116) — database side. Called from the sign-up paths and
// the Stripe webhook through lib/platform-growth/hooks.ts (never throws there),
// and from the affiliate / admin APIs.
import type { NextApiRequest } from 'next'
import type Stripe from 'stripe'
import { createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { getJwtSecret, randomCode } from '@/lib/security'
import { hashClickIp } from '@/lib/link-safety'
import { getClientIp } from '@/lib/middleware'
import {
  balances, cardFraudFlags, commissionAmount, coveredMonths, earningShare, maskEmail, monthNumber, normalizeCode, rateFor, reversalTotal,
  round2, signupFraudFlags, unreviewedFlags, type Balance, type CommissionRow, type FraudFlag, type PayoutRow, type ProgramSettings,
} from './core'
import { AFF_COOKIE, signAffCookie, verifyAffCookie, type AffCookie } from './cookie'
import { getProgramSettings } from './settings'

type DB = ReturnType<typeof supabaseAdmin>

// ── Hashes / cookie ───────────────────────────────────────────────────────────
type HeaderBag = Record<string, string | string[] | undefined>
const h = (headers: HeaderBag, k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] || '' : v || '' }

/** Pseudonymous device id: keyed hash of the browser's user agent + languages (never stored raw). */
export function deviceHash(headers: HeaderBag): string {
  const ua = h(headers, 'user-agent'), al = h(headers, 'accept-language')
  if (!ua) return ''
  const salt = process.env.LINK_IP_SALT || getJwtSecret() || 'wabek-aff'
  return `d:${createHash('sha256').update(`${salt}:${ua}|${al}`).digest('hex').slice(0, 24)}`
}

export function ipHashOf(req: Pick<NextApiRequest, 'headers' | 'socket'>): string {
  const ip = getClientIp(req as NextApiRequest)
  return ip && ip !== 'unknown' ? hashClickIp(ip) : ''
}

const cookieSecret = () => getJwtSecret() || ''

export function readAffCookie(cookies: Partial<Record<string, string>> | undefined, maxAgeDays: number): AffCookie | null {
  return verifyAffCookie(cookies?.[AFF_COOKIE], cookieSecret(), maxAgeDays)
}

export function newAffCookie(code: string, cookieDays: number): { value: string; header: string } | null {
  const secret = cookieSecret()
  if (!secret) return null
  const value = signAffCookie({ code, visitor: randomBytes(12).toString('base64url'), ts: Date.now() }, secret)
  const header = `${AFF_COOKIE}=${value}; Path=/; Max-Age=${cookieDays * 86400}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
  return { value, header }
}

// ── Profiles ──────────────────────────────────────────────────────────────────
export interface AffiliateProfile {
  id: string; user_id: string; code: string; status: 'pending' | 'approved' | 'rejected' | 'suspended'
  website: string | null; channels: string | null; payout_method: string; payout_details: string | null
  rate_override_pct: number | null; signup_ip_hash: string | null; signup_device_hash: string | null
  admin_note: string | null; approved_at: string | null; created_at: string; updated_at: string
}

export async function findAffiliateByCode(db: DB, code: string): Promise<AffiliateProfile | null> {
  const c = normalizeCode(code)
  if (!c) return null
  const { data } = await db.from('affiliate_profiles').select('*').eq('code', c).maybeSingle()
  return (data as AffiliateProfile) || null
}

/** A fresh unique code (8 characters, no look-alike letters). */
export async function uniqueCode(db: DB): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const code = randomCode(8)
    const { data } = await db.from('affiliate_profiles').select('id').eq('code', code).maybeSingle()
    if (!data) return code
  }
  return randomCode(12)
}

// ── Clicks ────────────────────────────────────────────────────────────────────
export async function logClick(db: DB, p: { affiliateId: string; visitor: string; ipHash: string; deviceHash: string; path: string; referrer: string }) {
  let referrerHost: string | null = null
  try { referrerHost = p.referrer ? new URL(p.referrer).host.slice(0, 120) : null } catch { /* ignore */ }
  const { error } = await db.from('affiliate_clicks').insert({
    affiliate_id: p.affiliateId, visitor_id: p.visitor, ip_hash: p.ipHash || null, device_hash: p.deviceHash || null,
    landing_path: p.path.slice(0, 200), referrer_host: referrerHost,
  })
  if (error) console.error('[affiliates] click insert failed:', error.message)
}

// ── Attribution (hook: onSignup) ──────────────────────────────────────────────
export async function attributeSignup(req: NextApiRequest, user: { id: string; email?: string | null; referred_by?: string | null }): Promise<void> {
  if (!user?.id || user.referred_by) return // reseller customers belong to the reseller
  const settings = await getProgramSettings()
  if (!settings.enabled) return
  const cookie = readAffCookie(req.cookies, settings.cookie_days)
  if (!cookie) return
  const db = supabaseAdmin()
  const aff = await findAffiliateByCode(db, cookie.code)
  if (!aff || aff.status !== 'approved') return

  const ipHash = ipHashOf(req)
  const dHash = deviceHash(req.headers as HeaderBag)
  const since = new Date(Date.now() - 86400_000).toISOString()
  const [{ data: affUser }, { count: recentSameIp }, { data: firstClick }] = await Promise.all([
    db.from('users').select('email').eq('id', aff.user_id).maybeSingle(),
    ipHash
      ? db.from('affiliate_referrals').select('id', { count: 'exact', head: true }).eq('affiliate_id', aff.id).eq('ip_hash', ipHash).gte('created_at', since)
      : Promise.resolve({ count: 0 }),
    db.from('affiliate_clicks').select('created_at').eq('affiliate_id', aff.id).eq('visitor_id', cookie.visitor).order('created_at').limit(1).maybeSingle(),
  ])
  const flags = signupFraudFlags({
    affiliate: { user_id: aff.user_id, email: affUser?.email, signup_ip_hash: aff.signup_ip_hash, signup_device_hash: aff.signup_device_hash },
    user, ipHash, deviceHash: dHash, recentSameIp: recentSameIp || 0,
  })
  const { error } = await db.from('affiliate_referrals').insert({
    affiliate_id: aff.id, referred_user_id: user.id, visitor_id: cookie.visitor,
    first_click_at: firstClick?.created_at || new Date(cookie.ts).toISOString(),
    ip_hash: ipHash || null, device_hash: dHash || null,
    status: flags.length ? 'flagged' : 'signed_up', fraud_flags: flags,
  })
  // 23505: already attributed (first touch wins).
  if (error && error.code !== '23505') console.error('[affiliates] referral insert failed:', error.message)
}

// ── Commission (hook: onPlatformInvoicePaid) ─────────────────────────────────
const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
export const fromMinor = (minor: number, currency: string) => (ZERO_DECIMAL.has(currency.toUpperCase()) ? minor : minor / 100)

async function cardFingerprint(invoice: Stripe.Invoice): Promise<{ chargeId: string | null; fingerprint: string | null }> {
  const chargeId = typeof invoice.charge === 'string' ? invoice.charge : invoice.charge?.id || null
  if (!chargeId || !process.env.STRIPE_SECRET_KEY) return { chargeId, fingerprint: null }
  try {
    const { getStripe } = await import('@/lib/stripe')
    const charge = typeof invoice.charge === 'object' && invoice.charge ? invoice.charge : await getStripe().charges.retrieve(chargeId)
    return { chargeId, fingerprint: charge.payment_method_details?.card?.fingerprint || null }
  } catch (e) {
    console.error('[affiliates] charge lookup failed:', (e as Error).message)
    return { chargeId, fingerprint: null }
  }
}

/** Card fingerprints of the affiliate's own platform Stripe customer (self-purchase check). */
async function affiliateOwnCards(db: DB, affiliateUserId: string): Promise<string[]> {
  if (!process.env.STRIPE_SECRET_KEY) return []
  try {
    const { data } = await db.from('users').select('stripe_customer_id').eq('id', affiliateUserId).maybeSingle()
    if (!data?.stripe_customer_id) return []
    const { getStripe } = await import('@/lib/stripe')
    const pms = await getStripe().paymentMethods.list({ customer: data.stripe_customer_id, type: 'card', limit: 20 })
    return pms.data.map(pm => pm.card?.fingerprint).filter((f): f is string => !!f)
  } catch (e) {
    console.error('[affiliates] own cards lookup failed:', (e as Error).message)
    return []
  }
}

export async function recordCommissionForInvoice(db: DB, p: { userId: string; invoice: Stripe.Invoice; planId: string }): Promise<void> {
  const { invoice } = p
  if (!invoice?.id || !(invoice.amount_paid > 0)) return
  const { data: ref, error: refReadErr } = await db.from('affiliate_referrals').select('*').eq('referred_user_id', p.userId).maybeSingle()
  if (refReadErr) throw new Error(`referral lookup failed: ${refReadErr.message}`)
  if (!ref || ref.status === 'rejected') return
  const { data: aff, error: affErr } = await db.from('affiliate_profiles').select('*').eq('id', ref.affiliate_id).maybeSingle()
  if (affErr) throw new Error(`affiliate lookup failed: ${affErr.message}`)
  if (!aff || aff.status !== 'approved' || aff.user_id === p.userId) return
  const settings = await getProgramSettings()
  if (!settings.enabled) return

  // Replay of the same invoice → nothing to do.
  const { data: existing } = await db.from('affiliate_commissions').select('id').eq('affiliate_id', aff.id).eq('payment_ref', invoice.id).maybeSingle()
  if (existing) return

  // The terms promise months, not invoices: a yearly payment uses up twelve of them and an
  // extra invoice after a plan change none. Only the part inside the promised months earns.
  const paidSec = invoice.status_transitions?.paid_at
  const paidAt = paidSec ? paidSec * 1000 : Date.now()
  const month = ref.first_paid_at ? monthNumber(Date.parse(ref.first_paid_at), paidAt) : 1
  const share = earningShare(settings, month, coveredMonths(invoice.lines?.data || []))
  if (share <= 0) return

  const { chargeId, fingerprint } = await cardFingerprint(invoice)
  const flags = new Set<FraudFlag>((ref.fraud_flags || []) as FraudFlag[])
  if (fingerprint) {
    const { data: others } = await db.from('affiliate_referrals').select('card_fingerprints').eq('affiliate_id', aff.id).neq('id', ref.id)
      .contains('card_fingerprints', [fingerprint]).limit(5)
    const otherCards = (others || []).flatMap(r => (r.card_fingerprints || []) as string[])
    for (const f of cardFraudFlags(fingerprint, otherCards, await affiliateOwnCards(db, aff.user_id))) flags.add(f)
  }

  // Mark the referral paid first so the tier counts this customer.
  const refUpdate: Record<string, unknown> = {}
  if (!ref.first_paid_at) refUpdate.first_paid_at = new Date(paidAt).toISOString()
  if (fingerprint && !(ref.card_fingerprints || []).includes(fingerprint)) refUpdate.card_fingerprints = [...(ref.card_fingerprints || []), fingerprint].slice(-10)
  const flagged = unreviewedFlags(flags, ref.reviewed_flags).length > 0
  refUpdate.fraud_flags = [...flags]
  refUpdate.status = flagged ? 'flagged' : 'paid'
  const { error: refErr } = await db.from('affiliate_referrals').update(refUpdate).eq('id', ref.id)
  if (refErr) throw new Error(`referral update failed: ${refErr.message}`)

  const { count: paidCount } = await db.from('affiliate_referrals').select('id', { count: 'exact', head: true })
    .eq('affiliate_id', aff.id).not('first_paid_at', 'is', null).neq('status', 'rejected')
  const rate = rateFor(settings, paidCount || 0, aff.rate_override_pct === null ? null : Number(aff.rate_override_pct))
  const currency = String(invoice.currency || 'usd').toUpperCase()
  const gross = round2(fromMinor(invoice.amount_paid, currency))
  const amount = commissionAmount(gross * share, rate)
  if (amount <= 0) return

  const { error } = await db.from('affiliate_commissions').insert({
    affiliate_id: aff.id, referral_id: ref.id, referred_user_id: p.userId, payment_ref: invoice.id, charge_ref: chargeId,
    period_index: month, gross_amount: gross, currency, rate_pct: rate, amount,
    status: flagged ? 'flagged' : 'pending',
    available_at: new Date(Date.now() + settings.hold_days * 86400_000).toISOString(),
  })
  if (error && error.code !== '23505') throw new Error(`commission insert failed: ${error.message}`)
}

// ── Reversal (hook: onChargeReversed) ─────────────────────────────────────────
export async function reverseCommissionsForCharge(db: DB, p: { kind: 'refund' | 'dispute'; charge: Stripe.Charge }): Promise<void> {
  const ch = p.charge
  if (!ch?.id) return
  const invoiceId = typeof ch.invoice === 'string' ? ch.invoice : ch.invoice?.id || null
  // Ids go into a PostgREST filter: Stripe ids only.
  if (!/^[A-Za-z0-9_]+$/.test(ch.id) || (invoiceId && !/^[A-Za-z0-9_]+$/.test(invoiceId))) return
  let q = db.from('affiliate_commissions').select('id, amount, reversed_amount, status, charge_ref, payment_ref')
  q = invoiceId ? q.or(`charge_ref.eq.${ch.id},payment_ref.eq.${invoiceId}`) : q.eq('charge_ref', ch.id)
  const { data: rows, error } = await q
  if (error) throw new Error(`commission lookup failed: ${error.message}`)
  for (const c of rows || []) {
    const total = reversalTotal({
      kind: p.kind, commission: Number(c.amount), alreadyReversed: Number(c.reversed_amount || 0),
      chargeAmount: ch.amount, amountRefunded: ch.amount_refunded,
    })
    if (total <= Number(c.reversed_amount || 0)) continue
    const full = total >= round2(Number(c.amount))
    const { error: uErr } = await db.from('affiliate_commissions').update({
      reversed_amount: total,
      ...(full ? { status: 'reversed', reversed_at: new Date().toISOString() } : {}),
      reversal_reason: p.kind === 'dispute' ? 'chargeback' : full ? 'refund' : 'partial_refund',
    }).eq('id', c.id)
    if (uErr) throw new Error(`commission reversal failed: ${uErr.message}`)
  }
}

// ── Totals and dashboard data ────────────────────────────────────────────────
export interface AffiliateTotals { signups: number; paid: number; flagged: number; clicks: number; clicks_30d: number; balances: Balance[]; open_request: boolean }

/**
 * Counts and balances of these affiliates, added up in the database (migration 569) so
 * they stay right however many rows there are. The affiliate page, the payout check
 * and the admin page all use this.
 */
export async function affiliateTotals(db: DB, ids: string[]): Promise<{ totals: Map<string, AffiliateTotals>; error: { message?: string; code?: string } | null }> {
  const totals = new Map<string, AffiliateTotals>()
  if (!ids.length) return { totals, error: null }
  const { data, error } = await db.rpc('affiliate_totals', { p_affiliates: ids })
  if (error) return { totals, error }
  for (const r of (data || []) as Record<string, unknown>[]) {
    const commissions = (r.commissions || []) as Omit<CommissionRow, 'available_at'>[]
    const payouts = (r.payouts || []) as PayoutRow[]
    totals.set(String(r.affiliate_id), {
      signups: Number(r.signups) || 0, paid: Number(r.paid) || 0, flagged: Number(r.flagged) || 0, clicks: Number(r.clicks) || 0, clicks_30d: Number(r.clicks_30d) || 0,
      // 'pending' rows whose hold is over already come as 'approved'.
      balances: balances(commissions.map(c => ({ ...c, available_at: '' })), payouts),
      open_request: payouts.some(p => p.status === 'requested' || p.status === 'approved'),
    })
  }
  return { totals, error: null }
}

/** Rows shown in the lists of the affiliate page (the figures above them count everything). */
const LIST = 100

export async function dashboardData(db: DB, aff: AffiliateProfile, settings: ProgramSettings) {
  const [sums, referrals, commissions, payouts] = await Promise.all([
    affiliateTotals(db, [aff.id]),
    db.from('affiliate_referrals').select('id, status, first_paid_at, created_at, referred:referred_user_id(email)', { count: 'exact' }).eq('affiliate_id', aff.id).order('created_at', { ascending: false }).limit(LIST),
    db.from('affiliate_commissions').select('id, period_index, gross_amount, currency, rate_pct, amount, reversed_amount, status, available_at, reversal_reason, created_at, referral_id', { count: 'exact' }).eq('affiliate_id', aff.id).order('created_at', { ascending: false }).limit(LIST),
    db.from('affiliate_payouts').select('id, amount, currency, method, status, reference, admin_note, requested_at, decided_at, paid_at', { count: 'exact' }).eq('affiliate_id', aff.id).order('requested_at', { ascending: false }).limit(LIST),
  ])
  const total = sums.totals.get(aff.id)
  const err = sums.error || referrals.error || commissions.error || payouts.error || (total ? null : { message: 'no totals' })
  if (err || !total) return { error: err }
  return {
    stats: {
      clicks: total.clicks, clicks_30d: total.clicks_30d, signups: total.signups, paid: total.paid,
      current_rate_pct: rateFor(settings, total.paid, aff.rate_override_pct === null ? null : Number(aff.rate_override_pct)),
    },
    balances: total.balances,
    open_request: total.open_request,
    totals: { referrals: referrals.count || 0, commissions: commissions.count || 0, payouts: payouts.count || 0 },
    referrals: (referrals.data || []).map(r => ({
      id: r.id, status: r.status, paid: !!r.first_paid_at, created_at: r.created_at,
      email: maskEmail((r.referred as unknown as { email?: string } | null)?.email),
    })),
    commissions: commissions.data || [],
    payouts: payouts.data || [],
  }
}
