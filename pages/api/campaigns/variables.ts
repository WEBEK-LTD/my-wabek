import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { contactVariableNames } from '@/lib/campaign-templates'

/** GET /api/campaigns/variables → { variables }: the contact variables a campaign text can use, most used first. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'campaigns')
  if (!user) return
  try {
    return res.status(200).json({ variables: await contactVariableNames(supabaseAdmin(), user.userId) })
  } catch (e) {
    console.error('[campaigns/variables] failed:', (e as Error).message)
    return res.status(500).json({ error: 'Failed to load contact variables' })
  }
}
