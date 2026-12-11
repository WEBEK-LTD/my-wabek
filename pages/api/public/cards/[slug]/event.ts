// POST /api/public/cards/:slug/event { kind: 'whatsapp' | 'call' | 'email' | 'share' } — tap counters of a public card.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { loadPublicCard, recordCardEvent } from '@/lib/field-team/cards'

const KINDS = new Set(['whatsapp', 'call', 'email', 'share'])

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const kind = String((req.body || {}).kind || '')
  if (!KINDS.has(kind)) return res.status(400).json({ error: 'Invalid event' })
  if (!(await hitRateLimit(`card-event:${getClientIp(req)}`, 60, 600))) return res.status(204).end()
  const db = supabaseAdmin()
  const card = await loadPublicCard(db, String(req.query.slug || ''))
  if (!card) return res.status(404).json({ error: 'Not found' })
  await recordCardEvent(db, card, kind as 'whatsapp', req.headers, req.socket?.remoteAddress)
  return res.status(204).end()
}
