import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { shownEntry } from '@/lib/growth/core/loyalty-core'
import { customerRowsInAccess, recordAccess } from '@/lib/governance/scope'

// GET /api/growth/loyalty/members/:id — one customer's points history.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_loyalty' })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: member } = await db.from('loyalty_accounts').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (!member || !(await customerRowsInAccess(await recordAccess(ctx.user), [member])).length) return res.status(404).json({ error: 'Not found' })
    const { data: tx } = await db.from('loyalty_transactions').select('*').eq('account_id', id).order('created_at', { ascending: false }).limit(200)
    return res.status(200).json({ member, transactions: (tx || []).map(shownEntry) })
  } catch (e) {
    return dbFail(res, e, 'load member')
  }
}
