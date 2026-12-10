import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountBySlug, businessOut, noStore, paymentsConfigured, publicError, publicReadLimit, serviceOut } from '@/lib/appointments/public'
import { loadServices, loadStaff, staffForService } from '@/lib/appointments/server'

// GET /api/public/booking/:slug — business card, bookable services and staff.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await publicReadLimit(req, res))) return
  noStore(res)
  try {
    const acc = await accountBySlug(req.query.slug)
    if (!acc) return res.status(404).json({ error: 'Not found' })
    const db = supabaseAdmin()
    const services = await loadServices(db, acc.settings.user_id, { activeOnly: true, publicOnly: true })
    const staff = await loadStaff(db, acc.settings.user_id, { activeOnly: true })
    const deposits = acc.access.deposits && await paymentsConfigured(db, acc.settings.user_id, acc.settings)
    const bookable = services.filter(s => staffForService(s, staff).length > 0)
    const staffIds = new Set(bookable.flatMap(s => staffForService(s, staff).map(x => x.id)))
    return res.status(200).json({
      business: businessOut(acc.settings),
      services: bookable.map(s => ({ ...serviceOut(s, acc.settings, deposits), staff_ids: staffForService(s, staff).map(x => x.id) })),
      staff: staff.filter(s => staffIds.has(s.id)).map(s => ({ id: s.id, name: s.name, color: s.color })),
    })
  } catch (e) {
    return publicError(res, e)
  }
}
