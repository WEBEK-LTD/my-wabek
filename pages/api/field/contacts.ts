// GET /api/field/contacts?q= → customers matching a name / phone (for planning visits and placing pins), with their map status.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireField, sendError } from '@/lib/field-team/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  try {
    const q = String(req.query.q || '').trim().slice(0, 60).replace(/[%,()*"'\\:]/g, ' ').trim()
    let query = applyAccess(ctx.db.from('contacts').select('id, name, phone').eq('user_id', ctx.ownerId), await recordAccess(ctx.user), 'contact').order('updated_at', { ascending: false, nullsFirst: false }).limit(20)
    if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q.replace(/\D/g, '') || q}%`)
    const { data, error } = await query
    if (error) throw error
    const ids = (data || []).map(c => c.id)
    const { data: geo } = ids.length ? await ctx.db.from('geo_locations').select('contact_id, status, address').in('contact_id', ids) : { data: [] }
    const g = new Map(((geo || []) as { contact_id: string; status: string; address: string | null }[]).map(x => [x.contact_id, x]))
    return res.status(200).json({ contacts: (data || []).map(c => ({ ...c, geo_status: g.get(c.id)?.status || null, address: g.get(c.id)?.address || null })) })
  } catch (e) {
    return sendError(res, e, 'field/contacts')
  }
}
