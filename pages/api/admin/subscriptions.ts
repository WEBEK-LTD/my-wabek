import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { escapeFilterValue } from '@/lib/security'

/**
 * GET /api/admin/subscriptions — subscribers (users with a subscriptions row).
 *
 *   ?page=1&limit=20&status=all|active|trialing|past_due|cancelled|paused
 *   &source=all|stripe|apple|google|reseller|manual&q=<name or email>
 *   → { subscriptions: AdminSubscription[], total, page, limit, stripe_dashboard }
 *
 *   ?summary=1 → { summary: { paying, trialing, mrr, stripe, apple, google, reseller, manual, manual_paid, cancelling } }
 *   ?export=csv (same filters) → text/csv with every matching row (max 5000)
 *
 * Source comes from stripe_subscription_id: 'apple:<originalTransactionId>' = Apple
 * In-App Purchase, 'google:<root token hash>' = Google Play Billing, 'rs:<resellerId>:<sub_id>' = billed on a reseller's own Stripe
 * account (paid to the reseller: not in paying / MRR, no amount), another value =
 * Stripe, NULL = plan assigned by an admin (or a gift). A manual row with a
 * payment_method (migration 392) was paid to support (Admin → Users → Activate
 * paid plan): it counts as paying and in MRR at the plan's list price.
 */

const STATUSES = ['active', 'trialing', 'past_due', 'cancelled', 'paused'] as const
const SOURCES = ['stripe', 'apple', 'google', 'reseller', 'manual'] as const
const EXPORT_CAP = 5000
const CHUNK = 1000

type Source = (typeof SOURCES)[number]
type DB = ReturnType<typeof supabaseAdmin>

interface PlanRef { id: string; name: string; price_monthly?: number | string | null; price_yearly?: number | string | null }
interface RawRow {
  id: string
  user_id: string
  plan_id: string | null
  stripe_subscription_id: string | null
  status: string
  billing_cycle: string | null
  current_period_start: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean | null
  payment_method?: string | null
  created_at: string
  updated_at: string | null
  users: {
    id: string; email: string; name: string | null; role: string; plan_id: string | null
    plan_expires_at: string | null; is_active: boolean | null; created_at: string
    plans?: { id: string; name: string; price_monthly?: number | null } | null
  } | null
  plans: PlanRef | null
}

const sourceOf = (sid: string | null | undefined): Source => {
  const s = String(sid || '')
  return s.startsWith('apple:') ? 'apple' : s.startsWith('google:') ? 'google' : s.startsWith('rs:') ? 'reseller' : s ? 'stripe' : 'manual'
}

const cyclePrice = (plan: PlanRef | null | undefined, cycle: string | null | undefined): number | null => {
  if (!plan) return null
  const monthly = Number(plan.price_monthly || 0)
  const yearly = Number(plan.price_yearly || 0)
  return cycle === 'yearly' ? (yearly > 0 ? yearly : monthly * 12) : monthly
}

// `*` (not a column list) so payment_method is included once migration 392 is applied
// and the query still works before it.
const SELECT = [
  '*,',
  'users!inner(id, email, name, role, plan_id, plan_expires_at, is_active, created_at, plans(id, name, price_monthly)),',
  'plans(id, name, price_monthly, price_yearly)',
].join(' ')

function shape(r: RawRow) {
  const { users: user, plans: plan, ...rest } = r
  const source = sourceOf(r.stripe_subscription_id)
  return {
    ...rest,
    source,
    amount: source === 'reseller' || (source === 'manual' && !r.payment_method) ? null : cyclePrice(plan, r.billing_cycle),
    user: user ? { ...user, is_active: user.is_active !== false } : null,
    plan,
  }
}
export type AdminSubscription = ReturnType<typeof shape>

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

function filtered(db: DB, p: { status?: string; source?: string; term: string }, count = false) {
  let query = db.from('subscriptions').select(SELECT, count ? { count: 'exact' } : undefined)
    .order('created_at', { ascending: false })
  if (p.status && p.status !== 'all') query = query.eq('status', p.status)
  if (p.source === 'manual') query = query.is('stripe_subscription_id', null)
  else if (p.source === 'apple') query = query.like('stripe_subscription_id', 'apple:%')
  else if (p.source === 'google') query = query.like('stripe_subscription_id', 'google:%')
  else if (p.source === 'reseller') query = query.like('stripe_subscription_id', 'rs:%')
  // NOT LIKE also drops NULLs, so this is "Stripe" only.
  else if (p.source === 'stripe') query = query.not('stripe_subscription_id', 'like', 'apple:%').not('stripe_subscription_id', 'like', 'google:%').not('stripe_subscription_id', 'like', 'rs:%')
  if (p.term) query = query.or(`email.ilike.%${p.term}%,name.ilike.%${p.term}%`, { referencedTable: 'users' })
  return query
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v)
  // Quote everything; neutralise spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

async function summary(db: DB) {
  const out = { paying: 0, trialing: 0, mrr: 0, stripe: 0, apple: 0, google: 0, reseller: 0, manual: 0, manual_paid: 0, cancelling: 0 }
  for (let from = 0; from < 100_000; from += CHUNK) {
    const { data, error } = await db.from('subscriptions')
      .select('*, plans(price_monthly, price_yearly)')
      .in('status', ['active', 'past_due', 'trialing'])
      .order('id')
      .range(from, from + CHUNK - 1)
    if (error) throw error
    const rows = (data || []) as unknown as { status: string; billing_cycle: string | null; stripe_subscription_id: string | null; cancel_at_period_end: boolean | null; payment_method?: string | null; current_period_end?: string | null; plans: PlanRef | null }[]
    for (const r of rows) {
      const source = sourceOf(r.stripe_subscription_id)
      if (r.status === 'trialing') { out.trialing++; continue }
      if (source === 'manual') {
        out.manual++
        // Paid to support (manual activation) and not ended: paying, in MRR at list price.
        const ended = r.current_period_end && Date.parse(r.current_period_end) < Date.now()
        if (!r.payment_method || ended) continue
        out.manual_paid++
      } else if (source === 'reseller') {
        // Paid to the reseller on their own Stripe account: not platform revenue.
        out.reseller++
        continue
      } else {
        out[source]++
      }
      // Paying: active + past_due with a billing id (Stripe, Apple, Google) or a paid manual activation.
      out.paying++
      if (r.cancel_at_period_end) out.cancelling++
      const monthly = Number(r.plans?.price_monthly || 0)
      const yearly = Number(r.plans?.price_yearly || 0)
      out.mrr += r.billing_cycle === 'yearly' && yearly > 0 ? yearly / 12 : monthly
    }
    if (rows.length < CHUNK) break
  }
  out.mrr = Math.round(out.mrr * 100) / 100
  return out
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()

  if (one(req.query.summary) === '1') {
    try {
      return res.status(200).json({ summary: await summary(db) })
    } catch (e) {
      console.error('[admin subscriptions] summary failed:', (e as { message?: string })?.message || e)
      return res.status(500).json({ error: 'Failed to load subscriptions' })
    }
  }

  const status = one(req.query.status)
  const source = one(req.query.source)
  if (status && status !== 'all' && !(STATUSES as readonly string[]).includes(status)) return res.status(400).json({ error: 'Invalid status' })
  if (source && source !== 'all' && !(SOURCES as readonly string[]).includes(source)) return res.status(400).json({ error: 'Invalid source' })
  // Escape PostgREST filter syntax; stripped chars become wildcards.
  const term = escapeFilterValue(one(req.query.q)).replace(/\s+/g, '%')
  const filters = { status, source, term }

  if (one(req.query.export) === 'csv') {
    const rows: AdminSubscription[] = []
    for (let from = 0; from < EXPORT_CAP; from += CHUNK) {
      const { data, error } = await filtered(db, filters).range(from, Math.min(from + CHUNK, EXPORT_CAP) - 1)
      if (error) {
        console.error('[admin subscriptions] export failed:', error.message)
        return res.status(500).json({ error: 'Failed to load subscriptions' })
      }
      rows.push(...((data || []) as unknown as RawRow[]).map(shape))
      if ((data || []).length < CHUNK) break
    }
    const header = ['name', 'email', 'plan', 'source', 'status', 'billing_cycle', 'amount', 'started', 'current_period_end', 'cancel_at_period_end', 'billing_id']
    const lines = rows.map(r => [
      r.user?.name, r.user?.email, r.plan?.name, r.source, r.status, r.billing_cycle, r.amount,
      r.created_at, r.current_period_end, r.cancel_at_period_end ? 'yes' : 'no', r.stripe_subscription_id,
    ].map(csvCell).join(','))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="subscribers-${new Date().toISOString().slice(0, 10)}.csv"`)
    res.setHeader('Cache-Control', 'no-store')
    // BOM so Excel opens UTF-8 (Arabic names) correctly.
    return res.status(200).send('﻿' + [header.join(','), ...lines].join('\r\n'))
  }

  const pageNum = Math.max(1, parseInt(one(req.query.page) || '1') || 1)
  const limitNum = Math.min(100, Math.max(1, parseInt(one(req.query.limit) || '20') || 20))
  const offset = (pageNum - 1) * limitNum

  const { data, error, count } = await filtered(db, filters, true).range(offset, offset + limitNum - 1)
  if (error) {
    console.error('[admin subscriptions] list failed:', error.message)
    return res.status(500).json({ error: 'Failed to load subscriptions' })
  }
  // Only the mode of the key (test/live) is used, to build dashboard links.
  const key = process.env.STRIPE_SECRET_KEY || ''
  const stripeDashboard = /^(sk|rk)_test_/.test(key) ? 'https://dashboard.stripe.com/test' : 'https://dashboard.stripe.com'
  return res.status(200).json({
    subscriptions: ((data || []) as unknown as RawRow[]).map(shape),
    total: count || 0,
    page: pageNum,
    limit: limitNum,
    stripe_dashboard: stripeDashboard,
  })
}
