import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isDateKey } from '@/lib/appointments/core'
import { typedPhone } from '@/lib/country-code'
import { accountBySlug, isHoneypot, noStore, publicError, publicWriteLimit } from '@/lib/appointments/public'
import { joinWaitlist } from '@/lib/appointments/waitlist'
import { findOrCreateContact, isUuid, loadServices, str } from '@/lib/appointments/server'

// POST /api/public/booking/:slug/waitlist { service_id, staff_id?, name, phone, preferred_date? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await publicWriteLimit(req, res))) return
  noStore(res)
  try {
    const acc = await accountBySlug(req.query.slug)
    if (!acc || !acc.settings.waitlist_enabled) return res.status(404).json({ error: 'Not found' })
    if (isHoneypot(req)) return res.status(400).json({ error: 'Invalid request' })
    const b = (req.body || {}) as Record<string, unknown>
    const name = str(b.name, 120)
    const db = supabaseAdmin()
    const uid = acc.settings.user_id
    if (!isUuid(b.service_id) || !name) return res.status(400).json({ error: 'Missing details', code: 'invalid_fields' })
    const phone = await typedPhone(db, uid, b.phone)
    if (!phone) return res.status(400).json({ error: 'A valid WhatsApp number with the country code is required', code: 'invalid_phone' })
    if (!(await loadServices(db, uid, { activeOnly: true, publicOnly: true })).some(s => s.id === b.service_id)) return res.status(404).json({ error: 'Service not found' })
    const contactId = await findOrCreateContact(db, uid, phone, name, null, { source: 'form', source_detail: { form: 'waitlist' } })
    await joinWaitlist(db, uid, { serviceId: b.service_id, staffId: isUuid(b.staff_id) ? b.staff_id : null, phone, name, preferredDate: isDateKey(b.preferred_date) ? b.preferred_date : null, contactId })
    return res.status(201).json({ ok: true })
  } catch (e) {
    return publicError(res, e)
  }
}
