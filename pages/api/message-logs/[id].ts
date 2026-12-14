// GET /api/message-logs/:id?kind=message|rejected|webhook — one log entry with
// its full meta / payload, status times, and links (contact, campaign, chat).
// kind=email_recipient|email_single|email_campaign|group_message|channel_post —
// an Email / Groups & Channels entry with its record, email events or send job.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { detail, messageLogsAllowed, PLAN_LOCKED, scopeFor } from '@/lib/message-logs/server'
import { channelDetail, isChannelDetailKind } from '@/lib/message-logs/channels-server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrPermission(req, res, 'message_logs', 'view')
  if (!user) return
  try {
    if (!(await messageLogsAllowed(user.userId))) return res.status(403).json(PLAN_LOCKED)
  } catch {
    return res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
  }
  const db = supabaseAdmin()
  const kind = String(req.query.kind || 'message')
  try {
    const scope = await scopeFor(db, user)
    const id = String(req.query.id || '')
    const d = isChannelDetailKind(kind) ? await channelDetail(db, scope, kind, id) : await detail(db, scope, kind, id)
    if (!d) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    return res.status(200).json({ kind, ...d })
  } catch (e) {
    console.error('[message-logs] detail failed:', (e as { message?: string })?.message)
    return res.status(500).json({ error: 'Failed to load the entry' })
  }
}
