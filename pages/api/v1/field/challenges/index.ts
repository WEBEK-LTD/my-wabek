// Public API — team challenges (#121).
//   GET /api/v1/field/challenges?status=active|ended|cancelled   (crm:read)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { phaseOf } from '@/lib/field-team/core/challenges'
import { check, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'challenges')
  if (!ctx) return
  try {
    let q = ctx.db.from('team_challenges').select('id, name, description, metric, mode, starts_at, ends_at, target, currency, participants, teams, prizes, status, ended_at, created_at').eq('user_id', ctx.ownerId)
    if (typeof req.query.status === 'string' && ['active', 'ended', 'cancelled'].includes(req.query.status)) q = q.eq('status', req.query.status)
    const rows = (check(await q.order('ends_at', { ascending: false }).limit(200)) || []) as { starts_at: string; ends_at: string; status: string }[]
    return res.status(200).json({ challenges: rows.map(c => ({ ...c, phase: phaseOf(c) })) })
  } catch (e) {
    return sendError(res, e, 'v1/field/challenges')
  }
}
