import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { hitRateLimit } from '@/lib/middleware'
import { typedPhone } from '@/lib/country-code'
import { isHoneypot, noStore, publicError, publicReadLimit, publicWriteLimit } from '@/lib/appointments/public'
import { lineSummary, sendNumber, takeTicket, todaysTickets, type LineRow } from '@/lib/appointments/queue'
import { loadSettings, planAccess, str } from '@/lib/appointments/server'

/**
 * GET  /api/public/queue/:lineToken   line name, open state, people waiting (QR landing page)
 * POST /api/public/queue/:lineToken   { name, phone } → { ticket_token, sent } | { already: true, sent }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const token = String(req.query.token || '')
  if (!/^[a-f0-9]{16,64}$/.test(token)) return res.status(404).json({ error: 'Not found' })
  if (!(await (req.method === 'GET' ? publicReadLimit : publicWriteLimit)(req, res))) return
  noStore(res)
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('queue_lines').select('*').eq('token', token).maybeSingle()
    const line = data as LineRow | null
    if (!line || !(await planAccess(line.user_id)).queue) return res.status(404).json({ error: 'Not found' })
    const settings = await loadSettings(db, line.user_id)
    if (req.method === 'GET') {
      const s = lineSummary(line, await todaysTickets(db, line, settings.timezone))
      return res.status(200).json({
        line: { name: line.name, is_open: line.is_open, welcome_text: line.welcome_text, avg_service_min: line.avg_service_min },
        business: { name: settings.business_name || '', logo_url: settings.logo_url, brand_color: settings.brand_color },
        waiting: s.waiting, est_wait_min: s.est_wait_min,
      })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    if (!line.is_open) return res.status(409).json({ error: 'This queue is closed right now', code: 'closed' })
    if (isHoneypot(req)) return res.status(400).json({ error: 'Invalid request' })
    const b = (req.body || {}) as Record<string, unknown>
    const name = str(b.name, 120)
    const phone = await typedPhone(db, line.user_id, b.phone)
    if (!name || !phone) return res.status(400).json({ error: 'Missing details', code: 'invalid_fields', fields: [!name && 'name', !phone && 'phone'].filter(Boolean) })
    const t = await takeTicket(db, line, { name, phone })
    if (t.existing) {
      // Somebody with this number is in the queue: only their WhatsApp gets the link.
      const again = await hitRateLimit(`queue-resend:${t.id}`, 2, 3600) ? await sendNumber(db, line, t, settings.timezone) : null
      return res.status(200).json({ already: true, sent: !!(again || t.message_sent_at) })
    }
    return res.status(201).json({ ticket_token: t.public_token, sent: !!t.message_sent_at })
  } catch (e) {
    return publicError(res, e)
  }
}
