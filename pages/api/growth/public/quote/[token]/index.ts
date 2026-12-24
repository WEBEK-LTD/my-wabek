import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync } from '@/lib/middleware'
import { findQuoteByToken, recordView, decideQuote, quoteVersion, withLiveStatus } from '@/lib/growth/quotes'
import { loadSettings } from '@/lib/growth/settings'
import { publicBrand, ipHash, deviceOf } from '@/lib/growth/public'
import { hasGrowthFeature } from '@/lib/growth/plan'

const limiter = rateLimitAsync({ maxRequests: 60, windowMs: 60 * 1000 })

// Public quote page data (/q/<token>).
// GET  — the quote as the customer sees it (no internal fields).
// POST — { action: 'view', view_id?, seconds? } open / time on page
//        { action: 'accept', name, version } · { action: 'decline', reason?, name?, version }
//        `version` = what the customer has in front of him; 409 quote_changed when it is another one now
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const q = await findQuoteByToken(String(req.query.token || ''))
  if (!q || q.status === 'draft' || !(await hasGrowthFeature(q.user_id, 'allow_quotes'))) return res.status(404).json({ error: 'Quote not found', code: 'not_found' })
  const quote = withLiveStatus(q)

  if (req.method === 'GET') {
    const settings = await loadSettings(q.user_id)
    return res.status(200).json({
      brand: await publicBrand(q.user_id, settings),
      version: quoteVersion(q),
      quote: {
        number: quote.number, title: quote.title, language: quote.language, currency: quote.currency,
        customer_name: quote.customer_name, customer_company: quote.customer_company, customer_phone: quote.customer_phone, customer_email: quote.customer_email,
        items: quote.items, discount_type: quote.discount_type, discount_value: quote.discount_value,
        subtotal: quote.subtotal, discount_total: quote.discount_total, tax_total: quote.tax_total, total: quote.total,
        valid_until: quote.valid_until, terms: quote.terms, notes: quote.notes, status: quote.status,
        sent_at: quote.sent_at, created_at: quote.created_at, accepted_at: quote.accepted_at, declined_at: quote.declined_at, decision_name: quote.decision_name,
      },
    })
  }

  const body = (req.body || {}) as Record<string, unknown>
  if (body.action === 'view') {
    const viewId = await recordView(q, { viewId: typeof body.view_id === 'string' ? body.view_id : null, seconds: Number(body.seconds) || 0, device: deviceOf(req.headers['user-agent']), ipHash: ipHash(req) })
    return res.status(200).json({ view_id: viewId })
  }
  if (body.action === 'accept' || body.action === 'decline') {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (body.action === 'accept' && name.length < 2) return res.status(400).json({ error: 'Type your name to accept', code: 'name_required' })
    const r = await decideQuote(q, { decision: body.action, name, reason: typeof body.reason === 'string' ? body.reason : '', version: typeof body.version === 'string' ? body.version : undefined })
    if (!r.ok) return res.status(409).json({ error: 'This quote can no longer be answered', code: r.code })
    return res.status(200).json({ ok: true })
  }
  return res.status(400).json({ error: 'Unknown action' })
}
