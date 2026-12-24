import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { cleanSegmentConditions, applySegmentConditions } from '@/lib/segments'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  // Reading contacts: members need at least view on contacts / segments.
  const user = await requireMemberAccess(req, res, 'segments', { write: false })
  if (!user) return
  const db = supabaseAdmin()

  const conditions = cleanSegmentConditions(Array.isArray(req.body?.conditions) ? req.body.conditions.slice(0, 20) : [])
  if (!conditions) return res.status(400).json({ error: 'Invalid conditions' })
  const operator = req.body?.operator === 'OR' ? 'OR' : 'AND'
  const query = applySegmentConditions(
    applyAccess(db.from('contacts').select('id, name, phone, tags', { count: 'exact' }).eq('user_id', user.userId), await recordAccess(user), 'contact').limit(10),
    conditions, operator)

  const { data, count, error } = await query
  if (error) {
    console.error('[segments/preview] failed:', error.message)
    return res.status(500).json({ error: 'Failed to load the preview' })
  }
  return res.status(200).json({ contacts: data || [], count: count || 0 })
}
