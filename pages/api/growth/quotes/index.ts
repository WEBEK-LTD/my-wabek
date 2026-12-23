import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, pageRange, str, uuid } from '@/lib/growth/api'
import { createQuote, quoteProblem, quotesThisMonth, whereLiveStatus, withLiveStatus, type QuoteRow } from '@/lib/growth/quotes'
import { quoteFigures } from '@/lib/growth/core/quote-math'
import { underLimit } from '@/lib/growth/plan'
import { escapeFilterValue, phoneSearch } from '@/lib/security'
import { CUSTOMER_NOT_OPEN, OUT_OF_SCOPE, applyAccess, hiddenLink, recordAccess } from '@/lib/governance/scope'
import { selectAll } from '@/lib/reports/server'

const LIST_COLS = 'id, number, title, customer_name, customer_phone, customer_company, currency, total, status, valid_until, sent_at, first_viewed_at, last_viewed_at, view_count, view_seconds, accepted_at, declined_at, deal_id, created_at, updated_at'

// GET  /api/growth/quotes?status=&q=&page=&limit=  — a page of the list, its total + figures over all quotes
// POST /api/growth/quotes                          — create a draft
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const limit = ctx.plan!.limits.max_quotes_month
      const used = await quotesThisMonth(ctx.ownerId)
      if (!underLimit(limit, used)) {
        return res.status(403).json({ error: `Your plan allows ${limit} quotes per month.`, code: 'plan_limit', limit, current: used, upgrade_required: true })
      }
      const hidden = await hiddenLink(access, { contact: uuid(req.body?.contact_id), deal: uuid(req.body?.deal_id) })
      if (hidden) return hidden === 'contact' ? res.status(400).json(CUSTOMER_NOT_OPEN) : res.status(404).json(OUT_OF_SCOPE)
      const problem = quoteProblem(req.body || {})
      if (problem) return res.status(400).json(problem)
      const quote = await createQuote(ctx.ownerId, req.body || {}, ctx.actorId, access)
      return res.status(201).json({ quote })
    }
    // Record scope (#99: quotes the member created, or their team's) and branch scope (#98: quotes.branch_id, migration 336).
    const visible = (cols: string, opts?: { count: 'exact'; head: true }) =>
      applyAccess(db.from('quotes').select(cols, opts).eq('user_id', ctx.ownerId), access, 'quote')
    const search = str(req.query.q, 80), status = str(req.query.status, 20)
    const matching = (cols: string, opts?: { count: 'exact'; head: true }) => {
      let q = visible(cols, opts)
      if (status) q = whereLiveStatus(q, status)
      if (search) {
        const v = escapeFilterValue(search)
        q = q.or(`number.ilike.%${v}%,customer_name.ilike.%${v}%,customer_company.ilike.%${v}%,customer_phone.ilike.%${phoneSearch(search) || v}%,title.ilike.%${v}%`)
      }
      return q
    }
    // The count apart from the rows: with both in one request, a page past the end is an error.
    const [list, count, all, used] = await Promise.all([
      matching(LIST_COLS).order('created_at', { ascending: false }).order('id').range(...pageRange(req)),
      matching('id', { count: 'exact', head: true }),
      selectAll<Pick<QuoteRow, 'status' | 'valid_until' | 'currency' | 'total' | 'view_count'>>(visible('status, valid_until, currency, total, view_count').order('id')),
      quotesThisMonth(ctx.ownerId),
    ])
    if (list.error || count.error) throw list.error || count.error
    const figures = quoteFigures(all), main = figures.by_currency[0]
    return res.status(200).json({
      quotes: (list.data || []).map(r => withLiveStatus(r as unknown as QuoteRow)),
      total: count.count || 0,
      // Over every quote the person may see, whatever the search and the status.
      stats: {
        ...figures,
        accepted: figures.by_status.accepted || 0,
        declined: figures.by_status.declined || 0,
        currency: main?.currency || null,
        open_value: main?.open_value || 0,
        accepted_value: main?.accepted_value || 0,
        used_this_month: used,
        limit_month: ctx.plan!.limits.max_quotes_month,
      },
    })
  } catch (e) {
    return dbFail(res, e, req.method === 'POST' ? 'create quote' : 'load quotes')
  }
}
