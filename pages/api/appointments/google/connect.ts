import type { NextApiRequest, NextApiResponse } from 'next'
import { signState } from '@/lib/security'
import { googleAuthUrl, googleConfig } from '@/lib/appointments/google'
import { isUuid, requireScheduling, sendError } from '@/lib/appointments/server'

// POST /api/appointments/google/connect { staff_id } → { url } of Google's consent screen.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireScheduling(req, res, 'appointments', { write: true })
  if (!ctx) return
  if (!ctx.access.google) return res.status(403).json({ error: 'Your plan does not include Google Calendar sync', code: 'plan_feature', feature: 'allow_google_calendar_sync', upgrade_required: true })
  if (!(await googleConfig())) return res.status(503).json({ error: 'Google Calendar is not configured on this server', code: 'google_not_configured' })
  const staffId = (req.body || {}).staff_id
  if (!isUuid(staffId)) return res.status(400).json({ error: 'Invalid staff', code: 'invalid_fields' })
  try {
    const { data } = await ctx.db.from('appointment_staff').select('id').eq('id', staffId).eq('user_id', ctx.userId).maybeSingle()
    if (!data) return res.status(404).json({ error: 'Not found' })
    const url = await googleAuthUrl(signState({ k: 'gcal', uid: ctx.userId, sid: staffId }, 900))
    return res.status(200).json({ url })
  } catch (e) {
    return sendError(res, e)
  }
}
