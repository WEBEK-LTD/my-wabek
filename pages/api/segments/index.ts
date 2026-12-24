import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { cleanSegmentConditions as cleanConditions, countSegmentContacts, countSegments } from '@/lib/segments'
import { refuseOverPlanLimit } from '@/lib/middleware'
import { recordAccess } from '@/lib/governance/scope'

const failed = (res: NextApiResponse, text: string, e: unknown) => {
  console.error('[segments]', text, (e as Error)?.message)
  return res.status(500).json({ error: text })
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'segments')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('contact_segments').select('*').eq('user_id', user.userId).order('created_at', { ascending: false })
    if (error) return failed(res, 'Failed to load segments', error)
    const rows = (data || []) as Record<string, any>[]
    // `?counts=0` keeps the stored counts.
    if (req.query.counts !== '0') await countSegments(user.userId, rows, await recordAccess(user))
    return res.status(200).json({ segments: rows })
  }

  if (req.method === 'POST') {
    const { name, description } = req.body || {}
    if (!name || typeof name !== 'string' || name.length > 200) return res.status(400).json({ error: 'name required' })
    const conditions = cleanConditions(req.body?.conditions)
    if (!conditions) return res.status(400).json({ error: 'Invalid conditions' })
    const operator = req.body?.operator === 'OR' ? 'OR' : 'AND'

    if (await refuseOverPlanLimit(res, user.userId, 'segments')) return

    // Count matching contacts
    let count: number
    try { count = await countSegmentContacts(user.userId, conditions, operator) } catch (e) { return failed(res, 'Failed to create segment', e) }

    const { data, error } = await db.from('contact_segments').insert({
      id: uuidv4(), user_id: user.userId, name,
      description: typeof description === 'string' ? description.slice(0, 1000) : null,
      conditions, operator,
      contact_count: count,
    }).select().single()

    if (error) return failed(res, 'Failed to create segment', error)
    return res.status(201).json({ segment: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
