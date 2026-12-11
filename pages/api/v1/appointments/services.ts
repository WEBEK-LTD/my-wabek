import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/appointments/api-v1'
import { loadServices, loadStaff, sendError, staffForService } from '@/lib/appointments/server'

// GET /api/v1/appointments/services — active services with the staff who perform them.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const services = await loadServices(ctx.db, ctx.userId, { activeOnly: true })
    const staff = await loadStaff(ctx.db, ctx.userId, { activeOnly: true })
    return res.status(200).json({
      services: services.map(s => ({ id: s.id, name: s.name, description: s.description, duration_min: s.duration_min, price: s.price, is_public: s.is_public, staff: staffForService(s, staff).map(x => ({ id: x.id, name: x.name })) })),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
