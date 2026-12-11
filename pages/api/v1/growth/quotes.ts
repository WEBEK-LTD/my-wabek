import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Growth } from '@/lib/growth/v1'
import { quoteLink, withLiveStatus, type QuoteRow } from '@/lib/growth/quotes'
import { digits } from '@/lib/growth/core/loyalty-core'
import { apiRecordScope, applyScope, SCOPE_COLUMNS } from '@/lib/governance/scope'

// GET /api/v1/growth/quotes?status=&phone=&limit= — quotes with their status and tracking (contacts:read).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Growth(req, res, { feature: 'allow_quotes', permission: 'contacts:read', methods: ['GET'] })
  if (!g) return
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50))
  // Member-scoped API keys see the member's quotes only (governance #99).
  let q = applyScope(supabaseAdmin().from('quotes').select('*').eq('user_id', g.auth.userId), await apiRecordScope(g.auth), SCOPE_COLUMNS.quote)
    .order('created_at', { ascending: false }).limit(limit)
  const phone = digits(req.query.phone)
  if (phone) q = q.eq('customer_phone', phone)
  const { data, error } = await q
  if (error) return res.status(500).json({ error: 'Failed to load quotes' })
  let rows = (data || []).map(r => withLiveStatus(r as QuoteRow))
  if (typeof req.query.status === 'string' && req.query.status) rows = rows.filter(r => r.status === req.query.status)
  return res.status(200).json({
    quotes: rows.map(r => ({
      id: r.id, number: r.number, title: r.title, status: r.status, currency: r.currency, total: Number(r.total),
      customer: { name: r.customer_name, phone: r.customer_phone, email: r.customer_email, company: r.customer_company },
      items: r.items, valid_until: r.valid_until, link: r.status === 'draft' ? null : quoteLink(r.public_token),
      deal_id: r.deal_id, order_id: r.order_id,
      tracking: { sent_at: r.sent_at, first_viewed_at: r.first_viewed_at, last_viewed_at: r.last_viewed_at, views: r.view_count, seconds_viewed: r.view_seconds },
      accepted_at: r.accepted_at, declined_at: r.declined_at, created_at: r.created_at,
    })),
  })
}
