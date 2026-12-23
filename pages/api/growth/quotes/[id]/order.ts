import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { orderOfQuote } from '@/lib/growth/adapters'
import { runAcceptAction, type QuoteRow } from '@/lib/growth/quotes'

// POST /api/growth/quotes/:id/order — create the order of an accepted quote that did not get one.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes', write: true })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid quote id' })
  const db = supabaseAdmin()
  const load = async () => {
    const { data, error } = await db.from('quotes').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (error) throw error
    return data as QuoteRow | null
  }
  try {
    const quote = await load()
    if (!quote) return res.status(404).json({ error: 'Quote not found' })
    if (quote.status !== 'accepted' || quote.accept_action !== 'create_order') return res.status(409).json({ error: 'Only an accepted quote that creates an order can do this.', code: 'not_accepted' })
    const { error } = await runAcceptAction(quote)
    if (error) return res.status(422).json({ error: 'The order could not be created.', code: error })
    const orderId = (await load())?.order_id
    return res.status(200).json({ order: orderId ? await orderOfQuote(ctx.ownerId, orderId, Number(quote.total)) : null })
  } catch (e) {
    return dbFail(res, e, 'create the order')
  }
}
