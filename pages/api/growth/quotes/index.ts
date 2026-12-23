import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, str } from '@/lib/growth/api'
import { createQuote, quotesThisMonth, withLiveStatus, type QuoteRow } from '@/lib/growth/quotes'
import { underLimit } from '@/lib/growth/plan'
import { escapeFilterValue, phoneSearch } from '@/lib/security'
import { recordScopeFor, applyScope, SCOPE_COLUMNS } from '@/lib/governance/scope'
import { applyBranch, branchScope } from '@/lib/crm-branches/scope'

const LIST_COLS = 'id, number, title, customer_name, customer_phone, customer_company, currency, total, status, valid_until, sent_at, first_viewed_at, last_viewed_at, view_count, view_seconds, accepted_at, declined_at, deal_id, created_at, updated_at'

// GET  /api/growth/quotes?status=&q=  — list + funnel stats
// POST /api/growth/quotes             — create a draft
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'POST') {
      const limit = ctx.plan!.limits.max_quotes_month
      const used = await quotesThisMonth(ctx.ownerId)
      if (!underLimit(limit, used)) {
        return res.status(403).json({ error: `Your plan allows ${limit} quotes per month.`, code: 'plan_limit', limit, current: used, upgrade_required: true })
      }
      const quote = await createQuote(ctx.ownerId, req.body || {}, ctx.actorId)
      return res.status(201).json({ quote })
    }
    let q = db.from('quotes').select(LIST_COLS).eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(300)
    // Record scope (#99: quotes the member created, or their team's) and branch scope (#98: quotes.branch_id, migration 336).
    const [scope, bScope] = await Promise.all([recordScopeFor(ctx.user), branchScope(db, ctx.ownerId, ctx.user)])
    q = applyBranch(applyScope(q, scope, SCOPE_COLUMNS.quote), bScope, null)
    const search = str(req.query.q, 80)
    if (search) {
      const v = escapeFilterValue(search)
      q = q.or(`number.ilike.%${v}%,customer_name.ilike.%${v}%,customer_phone.ilike.%${phoneSearch(search) || v}%,title.ilike.%${v}%`)
    }
    const { data, error } = await q
    if (error) throw error
    let quotes = (data || []).map(r => withLiveStatus(r as unknown as QuoteRow))
    const status = str(req.query.status, 20)
    if (status) quotes = quotes.filter(x => x.status === status)
    const all = (data || []).map(r => withLiveStatus(r as unknown as QuoteRow))
    const sent = all.filter(x => x.status !== 'draft')
    const stats = {
      total: all.length,
      sent: sent.length,
      viewed: sent.filter(x => x.view_count > 0).length,
      accepted: all.filter(x => x.status === 'accepted').length,
      declined: all.filter(x => x.status === 'declined').length,
      accepted_value: all.filter(x => x.status === 'accepted').reduce((s, x) => s + Number(x.total || 0), 0),
      open_value: all.filter(x => x.status === 'sent' || x.status === 'viewed').reduce((s, x) => s + Number(x.total || 0), 0),
      currency: all[0]?.currency || null,
      used_this_month: await quotesThisMonth(ctx.ownerId),
      limit_month: ctx.plan!.limits.max_quotes_month,
    }
    return res.status(200).json({ quotes, stats })
  } catch (e) {
    return dbFail(res, e, req.method === 'POST' ? 'create quote' : 'load quotes')
  }
}
