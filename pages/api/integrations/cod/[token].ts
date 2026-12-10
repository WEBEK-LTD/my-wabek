import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitAsync } from '@/lib/middleware'
import { applyCodDecision, codOrder, parseCodToken } from '@/lib/integrations/engine'
import { getProvider } from '@/lib/integrations/registry'
import { pickLang } from '@/lib/integrations/messages'
import type { NormalizedOrder } from '@/lib/integrations/types'

const limiter = rateLimitAsync({ maxRequests: 30, windowMs: 60 * 1000 })

// Public — the link sent to a cash-on-delivery customer on WhatsApp (/o/:token).
// GET  → the order summary; POST { decision: 'confirm' | 'cancel' } → pushed back to the store.
// The token is the order record id + an HMAC (lib/integrations/engine codToken).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'no-store')
  const recordId = parseCodToken(String(req.query.token || ''))
  if (!recordId) return res.status(404).json({ error: 'Link not valid', code: 'not_found' })
  const db = supabaseAdmin()
  try {
    const found = await codOrder(db, recordId)
    if (!found || found.row.status === 'disconnected') return res.status(404).json({ error: 'Order not found', code: 'not_found' })
    const { rec, row } = found
    const o = rec.data as NormalizedOrder & { codDecision?: string; codDecidedAt?: string }
    if (req.method === 'POST') {
      const decision = req.body?.decision === 'cancel' ? 'cancel' : req.body?.decision === 'confirm' ? 'confirm' : null
      if (!decision) return res.status(400).json({ error: 'Invalid decision', code: 'invalid_input' })
      if (['shipped', 'delivered', 'cancelled', 'refunded'].includes(String(rec.stage)) && !o.codDecision) {
        return res.status(409).json({ error: 'This order can no longer be changed', code: 'locked', stage: rec.stage })
      }
      const r = await applyCodDecision(db, recordId, decision)
      return res.status(r.ok ? 200 : 400).json(r)
    }
    let lang = row.settings?.language && row.settings.language !== 'auto' ? row.settings.language : null
    if (!lang) {
      const { data: u } = await db.from('users').select('language').eq('id', row.user_id).maybeSingle()
      lang = (u as { language?: string } | null)?.language || 'ar'
    }
    return res.status(200).json({
      store: row.display_name || getProvider(row.provider)?.name,
      lang: pickLang(lang),
      order: {
        number: o.number, total: o.total, items: (o.items || []).slice(0, 20).map(i => ({ name: i.name, quantity: i.quantity })),
        customer: (o.customer?.firstName || o.customer?.name || '').split(' ')[0], stage: rec.stage,
        decision: o.codDecision || null, decided_at: o.codDecidedAt || null,
      },
    })
  } catch (e) {
    console.error('[cod]', (e as Error)?.message)
    return res.status(500).json({ error: 'Something went wrong', code: 'server_error' })
  }
}
