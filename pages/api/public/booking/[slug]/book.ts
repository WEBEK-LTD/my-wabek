import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountBySlug, isHoneypot, noStore, publicError, publicWriteLimit } from '@/lib/appointments/public'
import { linkMinutes } from '@/lib/appointments/payments'
import { bookAppointment, isUuid, str } from '@/lib/appointments/server'

// POST /api/public/booking/:slug/book { service_id, staff_id?, starts_at, name, phone, email?, notes? }
// → { token, status, pay_url } (token = the manage link /book/manage/<token>)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await publicWriteLimit(req, res))) return
  noStore(res)
  try {
    const acc = await accountBySlug(req.query.slug)
    if (!acc) return res.status(404).json({ error: 'Not found' })
    if (isHoneypot(req)) return res.status(400).json({ error: 'Invalid request' })
    const b = (req.body || {}) as Record<string, unknown>
    const name = str(b.name, 120)
    if (!isUuid(b.service_id) || !name) return res.status(400).json({ error: 'Missing details', code: 'invalid_fields', fields: [!isUuid(b.service_id) && 'service_id', !name && 'name'].filter(Boolean) })
    const r = await bookAppointment(supabaseAdmin(), acc.settings.user_id, acc.settings, acc.access, {
      serviceId: b.service_id, staffId: isUuid(b.staff_id) ? b.staff_id : null, startsAt: String(b.starts_at || ''),
      name, phone: String(b.phone || ''), email: str(b.email, 200) || null, notes: str(b.notes, 1000) || null, source: 'public',
    })
    if (!r.ok) return res.status(r.code === 'slot_taken' ? 409 : 400).json({ error: r.error, code: r.code })
    return res.status(201).json({ token: r.appointment.manage_token, status: r.appointment.status, pay_url: r.payUrl || null, hold_minutes: linkMinutes(acc.settings.hold_minutes), sent: r.notified?.ok === true, hold_expires_at: r.appointment.hold_expires_at })
  } catch (e) {
    return publicError(res, e)
  }
}
