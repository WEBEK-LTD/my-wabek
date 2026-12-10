import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { queueStats, ticketLabel } from '@/lib/appointments/core'
import { noStore, publicError, publicReadLimit } from '@/lib/appointments/public'
import { todaysTickets, type LineRow, type TicketRow } from '@/lib/appointments/queue'
import { loadSettings } from '@/lib/appointments/server'

// GET /api/public/queue/ticket/:token — live position for the customer's ticket page (polled).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const token = String(req.query.token || '')
  if (!/^[a-f0-9]{16,64}$/.test(token)) return res.status(404).json({ error: 'Not found' })
  if (!(await publicReadLimit(req, res))) return
  noStore(res)
  try {
    const db = supabaseAdmin()
    const { data: t } = await db.from('queue_tickets').select('*').eq('public_token', token).maybeSingle()
    const ticket = t as TicketRow | null
    if (!ticket) return res.status(404).json({ error: 'Not found' })
    const { data: l } = await db.from('queue_lines').select('*').eq('id', ticket.line_id).maybeSingle()
    const line = l as LineRow | null
    if (!line) return res.status(404).json({ error: 'Not found' })
    const settings = await loadSettings(db, line.user_id)
    const tickets = await todaysTickets(db, line, settings.timezone)
    const st = queueStats(tickets, ticket.id, line.avg_service_min)
    const serving = tickets.filter(x => x.status === 'called').sort((a, b) => b.number - a.number)[0]
    return res.status(200).json({
      ticket: { label: ticketLabel(line.prefix, ticket.number), status: ticket.status, name: ticket.customer_name, created_at: ticket.created_at, ticket_date: ticket.ticket_date },
      ahead: st.ahead, est_wait_min: st.waitMin, now_serving: serving ? ticketLabel(line.prefix, serving.number) : null,
      line: { name: line.name },
      business: { name: settings.business_name || '', logo_url: settings.logo_url, brand_color: settings.brand_color },
    })
  } catch (e) {
    return publicError(res, e)
  }
}
