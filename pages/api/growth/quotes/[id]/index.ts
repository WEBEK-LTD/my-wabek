import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { orderOfQuote } from '@/lib/growth/adapters'
import { quoteFields, quoteLink, withLiveStatus, type QuoteRow } from '@/lib/growth/quotes'
import { loadSettings } from '@/lib/growth/settings'

// GET    /api/growth/quotes/:id  — quote + its view sessions + the order made from it
// PUT    /api/growth/quotes/:id  — edit (not after the customer decided)
// DELETE /api/growth/quotes/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes' })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid quote id' })
  const db = supabaseAdmin()
  try {
    const { data: row, error } = await db.from('quotes').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ error: 'Quote not found' })
    const quote = withLiveStatus(row as QuoteRow)

    if (req.method === 'GET') {
      const { data: views } = await db.from('quote_views').select('id, started_at, last_ping_at, seconds, device').eq('quote_id', id).order('started_at', { ascending: false }).limit(50)
      const order = quote.order_id ? await orderOfQuote(ctx.ownerId, quote.order_id, Number(quote.total)) : null
      return res.status(200).json({ quote, link: quoteLink(quote.public_token), views: views || [], order })
    }
    if (req.method === 'DELETE') {
      const { error: delErr } = await db.from('quotes').delete().eq('id', id).eq('user_id', ctx.ownerId)
      if (delErr) throw delErr
      return res.status(200).json({ ok: true })
    }
    if (quote.status === 'accepted' || quote.status === 'declined') {
      return res.status(409).json({ error: 'The customer already answered this quote. Duplicate it to make changes.', code: 'quote_decided' })
    }
    const settings = await loadSettings(ctx.ownerId)
    const fields = quoteFields({ ...quote, ...(req.body || {}) } as Record<string, unknown>, settings)
    const { data: updated, error: upErr } = await db.from('quotes').update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', ctx.ownerId).select('*').single()
    if (upErr) throw upErr
    return res.status(200).json({ quote: withLiveStatus(updated as QuoteRow) })
  } catch (e) {
    return dbFail(res, e, 'update quote')
  }
}
