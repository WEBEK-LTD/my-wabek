import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { sendQuote, type QuoteRow } from '@/lib/growth/quotes'
import { recordAccess, rowInAccess } from '@/lib/governance/scope'

// POST /api/growth/quotes/:id/send — send the quote link on WhatsApp.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes', write: true })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid quote id' })
  try {
    const { data: row } = await supabaseAdmin().from('quotes').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (!row || !rowInAccess(await recordAccess(ctx.user), 'quote', row)) return res.status(404).json({ error: 'Quote not found' })
    if (row.status === 'accepted' || row.status === 'declined') return res.status(409).json({ error: 'The customer already answered this quote.', code: 'quote_decided' })
    const r = await sendQuote(row as QuoteRow, ctx.actorId)
    if (!r.ok) return res.status(422).json({ error: r.error || 'Send failed', code: r.code || 'send_failed' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return dbFail(res, e, 'send quote')
  }
}
