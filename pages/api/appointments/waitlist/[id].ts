import type { NextApiRequest, NextApiResponse } from 'next'
import { check, isUuid, requireScheduling, sendError } from '@/lib/appointments/server'
import { outOfScope } from '@/lib/governance/scope'

// DELETE /api/appointments/waitlist/:id — removes the person from the waitlist.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const row = check(await ctx.db.from('appointment_waitlist').select('contact_id').eq('id', id).eq('user_id', ctx.userId).maybeSingle()) as { contact_id: string | null } | null
    if (!row || await outOfScope(ctx.user, 'contact', row.contact_id)) return res.status(404).json({ error: 'Not found' })
    const rows = check(await ctx.db.from('appointment_waitlist').update({ status: 'removed', updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ctx.userId).select('id')) as unknown[]
    if (!rows?.length) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ removed: true })
  } catch (e) {
    return sendError(res, e)
  }
}
