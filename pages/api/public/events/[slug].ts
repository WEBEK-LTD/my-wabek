import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { SLUG_RE } from '@/lib/appointments/core'
import { isHoneypot, noStore, publicError, publicReadLimit, publicWriteLimit } from '@/lib/appointments/public'
import { registerForEvent, seatsTaken, type EventRow } from '@/lib/appointments/events'
import { paymentsConfigured } from '@/lib/appointments/payments'
import { loadSettings, planAccess, str } from '@/lib/appointments/server'

/**
 * GET  /api/public/events/:slug   published event page data
 * POST /api/public/events/:slug   { name, phone, email? } → { code, status, pay_url, sent } | { already: true, sent }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const slug = String(req.query.slug || '')
  if (!SLUG_RE.test(slug)) return res.status(404).json({ error: 'Not found' })
  if (!(await (req.method === 'GET' ? publicReadLimit : publicWriteLimit)(req, res))) return
  noStore(res)
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('crm_events').select('*').eq('slug', slug).eq('is_published', true).maybeSingle()
    const ev = data as EventRow | null
    if (!ev) return res.status(404).json({ error: 'Not found' })
    const access = await planAccess(ev.user_id)
    if (!access.events) return res.status(404).json({ error: 'Not found' })
    const settings = await loadSettings(db, ev.user_id)
    if (req.method === 'GET') {
      const taken = await seatsTaken(db, ev.id)
      const past = Date.parse(ev.ends_at || ev.starts_at) < Date.now()
      return res.status(200).json({
        event: {
          title: ev.title, description: ev.description, venue: ev.venue, cover_url: ev.cover_url, starts_at: ev.starts_at, ends_at: ev.ends_at,
          price: Number(ev.price) || 0, currency: ev.currency, capacity: ev.capacity, seats_left: ev.capacity ? Math.max(0, ev.capacity - taken) : null,
          open: ev.registration_open && !past && (!ev.capacity || taken < ev.capacity), past,
          payments_ready: Number(ev.price) <= 0 || (access.deposits && await paymentsConfigured(db, ev.user_id, settings)),
        },
        business: { name: settings.business_name || '', logo_url: settings.logo_url, brand_color: settings.brand_color, timezone: settings.timezone },
      })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    if (isHoneypot(req)) return res.status(400).json({ error: 'Invalid request' })
    const b = (req.body || {}) as Record<string, unknown>
    const name = str(b.name, 120)
    if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] })
    const r = await registerForEvent(db, settings, ev, { name, phone: String(b.phone || ''), email: str(b.email, 200) || null })
    if (!r.ok) return res.status(r.code === 'full' || r.code === 'closed' ? 409 : 400).json({ error: r.error, code: r.code })
    // Anybody can type any number: the ticket of somebody who is registered only goes to their WhatsApp.
    if (r.already) return res.status(200).json({ already: true, sent: r.notified?.ok === true || !!r.registration.ticket_sent_at })
    return res.status(201).json({ code: r.registration.ticket_code, status: r.registration.status, pay_url: r.payUrl || null, sent: r.notified?.ok === true })
  } catch (e) {
    return publicError(res, e)
  }
}
