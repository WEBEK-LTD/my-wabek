// /api/admin/affiliates — platform admin.
//   GET  program settings, counts, and one page of ?view=affiliates (with stats; waiting
//        applications first) | commissions (&filter=flagged) | payouts (open requests first,
//        their payout details decrypted for paying them)
//   PUT  save program settings
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret } from '@/lib/secret-box'
import { logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail, intParam } from '@/lib/platform-growth/http'
import { totalPastEnd } from '@/lib/contacts-query'
import { affiliateTotals } from '@/lib/platform-growth/affiliates/server'
import { getProgramSettings, saveProgramSettings } from '@/lib/platform-growth/affiliates/settings'

type U = { name?: string | null; email?: string | null } | null
type Row = Record<string, unknown>
type Answer = { data: unknown; count: number | null; error: { message: string; code?: string; details?: string | null } | null }
type Query = { range: (from: number, to: number) => PromiseLike<Answer> }

const PAGE = 50
const OPEN = ['requested', 'approved']

/** One page of a list that starts with the rows that need a decision, then all others. */
async function firstThenRest(first: () => Query, rest: () => Query, page: number): Promise<{ rows: Row[]; total: number; error: Answer['error'] }> {
  const from = (page - 1) * PAGE
  const a = await first().range(from, from + PAGE - 1)
  const pastA = totalPastEnd(a.error)
  if (a.error && pastA === null) return { rows: [], total: 0, error: a.error }
  const nFirst = pastA ?? a.count ?? 0
  const top = (a.data || []) as Row[]
  const left = PAGE - top.length
  const start = Math.max(0, from - nFirst)
  const b = await rest().range(start, start + Math.max(1, left) - 1)
  const pastB = totalPastEnd(b.error)
  if (b.error && pastB === null) return { rows: [], total: 0, error: b.error }
  return { rows: [...top, ...((b.data || []) as Row[]).slice(0, left)], total: nFirst + (pastB ?? b.count ?? 0), error: null }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  if (req.method === 'PUT') {
    const { settings, error } = await saveProgramSettings(req.body?.settings ?? req.body, admin.userId)
    if (error) return fail(res, 500, 'server_error', 'Could not save the settings')
    await logAction({ userId: admin.userId, action: 'admin_affiliate_settings', details: settings as unknown as Record<string, unknown>, ipAddress: getClientIp(req) })
    return res.status(200).json({ settings })
  }

  const view = ['commissions', 'payouts'].includes(String(req.query.view)) ? String(req.query.view) : 'affiliates'
  const page = intParam(req.query.page, 1, 1, 100_000)
  const head = (table: string) => db.from(table).select('id', { count: 'exact', head: true })
  const [settings, approved, pending, flagged, open] = await Promise.all([
    getProgramSettings(),
    head('affiliate_profiles').eq('status', 'approved'),
    head('affiliate_profiles').eq('status', 'pending'),
    head('affiliate_commissions').eq('status', 'flagged'),
    head('affiliate_payouts').in('status', OPEN),
  ])
  const countErr = approved.error || pending.error || flagged.error || open.error
  if (countErr) return dbFail(res, 'admin affiliates', countErr)
  const base = {
    settings, page_size: PAGE,
    counts: { approved: approved.count || 0, pending: pending.count || 0, flagged: flagged.count || 0, open_payouts: open.count || 0 },
  }
  const person = (a: unknown) => {
    const p = a as { code: string; user: U } | null
    return p ? { code: p.code, name: p.user?.name || null, email: p.user?.email || null } : null
  }

  if (view === 'commissions') {
    let q = db.from('affiliate_commissions')
      .select('id, affiliate_id, referral_id, period_index, gross_amount, currency, rate_pct, amount, reversed_amount, status, available_at, reversal_reason, payment_ref, created_at, referred:referred_user_id(email), affiliate:affiliate_id(code, user:user_id(name, email)), referral:referral_id(fraud_flags)', { count: 'exact' })
    if (req.query.filter === 'flagged') q = q.eq('status', 'flagged')
    const { data, count, error } = await q.order('created_at', { ascending: false }).order('id').range((page - 1) * PAGE, page * PAGE - 1)
    const past = totalPastEnd(error)
    if (error && past === null) return dbFail(res, 'admin affiliate commissions', error)
    return res.status(200).json({
      ...base, total: past ?? count ?? 0,
      commissions: (data || []).map(({ referred, affiliate, referral, ...c }) => ({
        ...c, referred_email: (referred as unknown as U)?.email || null, affiliate: person(affiliate),
        fraud_flags: (referral as unknown as { fraud_flags?: string[] } | null)?.fraud_flags || [],
      })),
    })
  }

  if (view === 'payouts') {
    const cols = 'id, affiliate_id, amount, currency, method, status, reference, admin_note, requested_at, decided_at, paid_at, affiliate:affiliate_id(code, payout_details, user:user_id(name, email))'
    const list = () => db.from('affiliate_payouts').select(cols, { count: 'exact' }).order('requested_at', { ascending: false }).order('id')
    const { rows, total, error } = await firstThenRest(() => list().in('status', OPEN), () => list().not('status', 'in', `(${OPEN.join(',')})`), page)
    if (error) return dbFail(res, 'admin affiliate payouts', error)
    return res.status(200).json({
      ...base, total,
      payouts: rows.map(({ affiliate, ...p }) => ({
        ...p, affiliate: person(affiliate),
        // Only shown for requests that still have to be paid.
        payout_details: OPEN.includes(String(p.status))
          ? decryptSecret((affiliate as { payout_details?: string | null } | null)?.payout_details, `affiliate:${p.affiliate_id}`) : null,
      })),
    })
  }

  const list = () => db.from('affiliate_profiles')
    .select('id, user_id, code, status, website, channels, payout_method, rate_override_pct, admin_note, approved_at, created_at, user:user_id(name, email)', { count: 'exact' })
    .order('created_at', { ascending: false }).order('id')
  const { rows, total, error } = await firstThenRest(() => list().eq('status', 'pending'), () => list().neq('status', 'pending'), page)
  if (error) return dbFail(res, 'admin affiliates', error)
  const { totals, error: sumErr } = await affiliateTotals(db, rows.map(p => String(p.id)))
  if (sumErr) return dbFail(res, 'admin affiliate totals', sumErr)
  return res.status(200).json({
    ...base, total,
    affiliates: rows.map(({ user, ...p }) => {
      const s = totals.get(String(p.id))
      return {
        ...p, rate_override_pct: p.rate_override_pct === null ? null : Number(p.rate_override_pct),
        name: (user as U)?.name || null, email: (user as U)?.email || null,
        clicks_30d: s?.clicks_30d || 0, signups: s?.signups || 0, paid: s?.paid || 0, flagged: s?.flagged || 0, balances: s?.balances || [],
      }
    }),
  })
}
