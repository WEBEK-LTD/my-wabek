import { NextApiRequest, NextApiResponse } from 'next'
import type Stripe from 'stripe'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { escapeFilterValue } from '@/lib/security'
import { getStripe } from '@/lib/stripe'

/**
 * GET /api/admin/invoices — Stripe invoices (read-only).
 *
 *   ?status=all|paid|open|void|uncollectible|draft&from=YYYY-MM-DD&to=YYYY-MM-DD
 *   &limit=25&cursor=<invoice id>&q=<customer email / name, or invoice number>
 *   → { configured: true, invoices: AdminInvoice[], has_more, next_cursor, stripe_dashboard }
 *
 *   ?summary=1 (same range) → { configured: true, summary: { paid_count, paid_totals: [{ currency, amount }], capped } }
 *
 * Without STRIPE_SECRET_KEY: 200 { configured: false }.
 * Apple In-App Purchase / Google Play payments have no Stripe invoice (App Store Connect / Play Console report them);
 * support-activated payments are in manual_payments (migration 392).
 */

const STATUSES = ['paid', 'open', 'void', 'uncollectible', 'draft'] as const
const DAY = /^\d{4}-\d{2}-\d{2}$/
const SUMMARY_CAP = 1000
const SEARCH_CUSTOMERS = 5
// Currencies Stripe expresses without minor units.
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf'])

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
const major = (minor: number | null | undefined, currency: string) =>
  ZERO_DECIMAL.has(currency.toLowerCase()) ? Number(minor || 0) : Number(minor || 0) / 100
const iso = (unix: number | null | undefined) => (unix ? new Date(unix * 1000).toISOString() : null)

interface UserRef { id: string; name: string | null; email: string; stripe_customer_id: string }

function shape(inv: Stripe.Invoice, users: Map<string, UserRef>) {
  const cust = inv.customer
  const customerId = typeof cust === 'string' ? cust : cust?.id || null
  const expanded = cust && typeof cust !== 'string' && !('deleted' in cust && cust.deleted) ? (cust as Stripe.Customer) : null
  const user = customerId ? users.get(customerId) : undefined
  const currency = inv.currency || 'usd'
  const minor = inv.status === 'paid' ? inv.amount_paid : inv.status === 'open' || inv.status === 'uncollectible' ? inv.amount_due : inv.total
  const line = inv.lines?.data?.[0]
  return {
    id: inv.id,
    number: inv.number || null,
    created: iso(inv.created),
    status: inv.status || 'draft',
    currency,
    amount: major(minor, currency),
    amount_paid: major(inv.amount_paid, currency),
    amount_due: major(inv.amount_due, currency),
    customer_id: customerId,
    customer_name: inv.customer_name || expanded?.name || null,
    customer_email: inv.customer_email || expanded?.email || null,
    user: user ? { id: user.id, name: user.name, email: user.email } : null,
    description: line?.description || inv.description || null,
    billing_reason: inv.billing_reason || null,
    hosted_invoice_url: inv.hosted_invoice_url || null,
    invoice_pdf: inv.invoice_pdf || null,
  }
}
export type AdminInvoice = ReturnType<typeof shape>

/** created range in unix seconds; `to` is inclusive (end of that UTC day). */
function rangeOf(from?: string, to?: string): Stripe.RangeQueryParam | undefined {
  const r: Stripe.RangeQueryParam = {}
  if (from) r.gte = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000)
  if (to) r.lte = Math.floor(Date.parse(`${to}T23:59:59Z`) / 1000)
  return r.gte || r.lte ? r : undefined
}

/** Our users for these Stripe customers (map customer id → user). */
async function usersFor(customerIds: string[]): Promise<Map<string, UserRef>> {
  const map = new Map<string, UserRef>()
  const ids = Array.from(new Set(customerIds.filter(Boolean)))
  if (!ids.length) return map
  const { data, error } = await supabaseAdmin().from('users').select('id, name, email, stripe_customer_id').in('stripe_customer_id', ids)
  if (error) { console.error('[admin invoices] user lookup failed:', error.message); return map }
  for (const u of (data || []) as UserRef[]) map.set(u.stripe_customer_id, u)
  return map
}

/** Stripe customers matching a search term: our users first, then Stripe by exact email. */
async function customersMatching(stripe: Stripe, q: string): Promise<string[]> {
  const ids = new Set<string>()
  const term = escapeFilterValue(q).replace(/\s+/g, '%')
  if (term) {
    const { data, error } = await supabaseAdmin().from('users').select('stripe_customer_id')
      .not('stripe_customer_id', 'is', null)
      .or(`email.ilike.%${term}%,name.ilike.%${term}%`)
      .limit(SEARCH_CUSTOMERS)
    if (error) throw new Error(`user search failed: ${error.message}`)
    for (const u of data || []) if (u.stripe_customer_id) ids.add(String(u.stripe_customer_id))
  }
  if (ids.size < SEARCH_CUSTOMERS && q.includes('@')) {
    const found = await stripe.customers.list({ email: q.trim(), limit: SEARCH_CUSTOMERS })
    for (const c of found.data) ids.add(c.id)
  }
  return Array.from(ids).slice(0, SEARCH_CUSTOMERS)
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  let stripe: Stripe
  try { stripe = getStripe() } catch { return res.status(200).json({ configured: false }) }

  const status = one(req.query.status)
  const from = one(req.query.from)
  const to = one(req.query.to)
  const cursor = one(req.query.cursor)
  const q = (one(req.query.q) || '').trim().slice(0, 100)
  if (status && status !== 'all' && !(STATUSES as readonly string[]).includes(status)) return res.status(400).json({ error: 'Invalid status' })
  if ((from && !DAY.test(from)) || (to && !DAY.test(to))) return res.status(400).json({ error: 'Invalid date' })
  if (cursor && !/^in_[A-Za-z0-9]+$/.test(cursor)) return res.status(400).json({ error: 'Invalid cursor' })
  const limit = Math.min(100, Math.max(1, parseInt(one(req.query.limit) || '25') || 25))
  const created = rangeOf(from, to)
  const statusParam = status && status !== 'all' ? (status as Stripe.InvoiceListParams.Status) : undefined
  const key = process.env.STRIPE_SECRET_KEY || ''
  const stripeDashboard = /^(sk|rk)_test_/.test(key) ? 'https://dashboard.stripe.com/test' : 'https://dashboard.stripe.com'

  try {
    if (one(req.query.summary) === '1') {
      // Paid invoices in the range, summed per currency (capped to keep the request short).
      const totals = new Map<string, number>()
      let paidCount = 0
      let capped = false
      await stripe.invoices.list({ status: 'paid', created, limit: 100 }).autoPagingEach((inv) => {
        if (paidCount >= SUMMARY_CAP) { capped = true; return false }
        paidCount++
        const cur = inv.currency || 'usd'
        totals.set(cur, (totals.get(cur) || 0) + major(inv.amount_paid, cur))
        return undefined
      })
      const paidTotals = Array.from(totals, ([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
        .sort((a, b) => b.amount - a.amount)
      return res.status(200).json({ configured: true, summary: { paid_count: paidCount, paid_totals: paidTotals, capped } })
    }

    let invoices: Stripe.Invoice[] = []
    let hasMore = false

    if (q) {
      // Invoice number (e.g. "A1B2C3D4-0007") → search API; otherwise by customer.
      if (/^[A-Z0-9]{4,}-\d{3,}$/i.test(q)) {
        try {
          const found = await stripe.invoices.search({ query: `number:"${q.toUpperCase()}"`, limit: 10, expand: ['data.customer'] })
          invoices = found.data
        } catch (e) {
          console.warn('[admin invoices] number search unavailable:', (e as Error).message)
        }
      }
      if (!invoices.length) {
        const customers = await customersMatching(stripe, q)
        const lists = await Promise.all(customers.map(customer =>
          stripe.invoices.list({ customer, status: statusParam, created, limit: 100, expand: ['data.customer'] })))
        invoices = lists.flatMap(l => l.data).sort((a, b) => b.created - a.created)
        hasMore = lists.some(l => l.has_more) || invoices.length > 100
        invoices = invoices.slice(0, 100)
      }
      if (statusParam) invoices = invoices.filter(i => i.status === statusParam)
      if (created) invoices = invoices.filter(i => (!created.gte || i.created >= created.gte) && (!created.lte || i.created <= created.lte))
    } else {
      const page = await stripe.invoices.list({
        status: statusParam, created, limit, starting_after: cursor || undefined, expand: ['data.customer'],
      })
      invoices = page.data
      hasMore = page.has_more
    }

    const users = await usersFor(invoices.map(i => (typeof i.customer === 'string' ? i.customer : i.customer?.id || '')))
    const rows = invoices.map(i => shape(i, users))
    return res.status(200).json({
      configured: true,
      invoices: rows,
      has_more: hasMore,
      // Search results come in one batch (no cursor).
      next_cursor: !q && hasMore && rows.length ? rows[rows.length - 1].id : null,
      stripe_dashboard: stripeDashboard,
    })
  } catch (e) {
    const err = e as { type?: string; message?: string }
    console.error('[admin invoices] Stripe request failed:', err?.type || '', err?.message || e)
    if (err?.type === 'StripeAuthenticationError') return res.status(502).json({ error: 'Stripe rejected the API key' })
    return res.status(502).json({ error: 'Failed to load invoices from Stripe' })
  }
}
