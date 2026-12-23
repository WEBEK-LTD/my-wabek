import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances } from '@/lib/inbox-access'
import { alertsOfNumbers } from '@/lib/number-health/server/access'

// GET  /api/number-health/alerts?before=<iso>  — 50 at a time
// POST /api/number-health/alerts { read: 'all' | string[] }  — mark read
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'send_quality', { write: false })
  if (!user) return
  const db = supabaseAdmin()
  const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
  if (req.method === 'GET') {
    let q = db.from('number_health_alerts').select('id, instance_id, kind, severity, details, channels, created_at, read_at').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(50)
    if (typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before))) q = q.lt('created_at', req.query.before)
    if (allowed) q = q.or(alertsOfNumbers(allowed))
    const { data, error } = await q
    if (error) return res.status(500).json({ error: 'Failed to load alerts' })
    return res.status(200).json({ alerts: data || [] })
  }
  if (req.method === 'POST') {
    const read = req.body?.read
    let q = db.from('number_health_alerts').update({ read_at: new Date().toISOString() }).eq('user_id', user.userId).is('read_at', null)
    if (Array.isArray(read)) q = q.in('id', read.filter((x: unknown) => typeof x === 'string').slice(0, 200))
    else if (read !== 'all') return res.status(400).json({ error: 'read must be "all" or a list of ids' })
    if (allowed) q = q.or(alertsOfNumbers(allowed))
    const { error } = await q
    if (error) return res.status(500).json({ error: 'Failed to update alerts' })
    return res.status(200).json({ ok: true })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
