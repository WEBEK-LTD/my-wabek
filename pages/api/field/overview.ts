// GET /api/field/overview — plan access, usage, people (gates every field-team screen).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { accountPeople, fieldAccess, sendError, usageThisMonth } from '@/lib/field-team/server'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'field_team')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const access = await fieldAccess(user.userId)
    const probe = await db.from('kiosk_devices').select('id', { head: true, count: 'exact' }).eq('user_id', user.userId)
    const migrated = !(probe.error && isMissingDbObject(probe.error))
    const [usage, people] = migrated ? await Promise.all([usageThisMonth(db, user.userId), accountPeople(db, user.userId)]) : [{ geocodes: 0, serials: 0 }, []]
    return res.status(200).json({
      access, migrated, usage, people,
      me: user.actualUserId || user.userId,
      is_manager: !user.actualUserId || user.memberRole === 'admin',
    })
  } catch (e) {
    return sendError(res, e)
  }
}
