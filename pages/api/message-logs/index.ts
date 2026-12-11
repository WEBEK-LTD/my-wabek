// GET /api/message-logs — Dashboard → Logs and the mobile Logs screen.
//   ?tab=api|system|webhooks  &from=YYYY-MM-DD &to=YYYY-MM-DD (max 92 days, default last 7)
//   &status=success|pending|failed &channel= &instance_id= &source= (system) &api_key_id= (api)
//   &q=<phone digits> &cursor=<from the previous page> &summary=0 (skip the counts) &options=1
// Read-only. Team members need "view" on Message logs; plan flag allow_message_logs.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import {
  filterOptions, listRows, messageLogsAllowed, parseFilters, PLAN_LOCKED, scopeFor, summary, webhookRows,
} from '@/lib/message-logs/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrPermission(req, res, 'message_logs', 'view')
  if (!user) return
  try {
    if (!(await messageLogsAllowed(user.userId))) return res.status(200).json({ locked: true, ...PLAN_LOCKED })
  } catch {
    return res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
  }
  const db = supabaseAdmin()
  const f = parseFilters(req.query as Record<string, unknown>)
  try {
    const scope = await scopeFor(db, user)
    const wantSummary = req.query.summary !== '0' && !f.cursor
    const options = req.query.options === '1' ? await filterOptions(db, scope) : undefined
    if (f.tab === 'webhooks') {
      const w = await webhookRows(db, f, scope)
      return res.status(200).json({ tab: f.tab, from: f.from, to: f.to, rows: w.rows, next: w.next, summary: wantSummary ? w.summary : undefined, account_wide: scope.accountWide, options })
    }
    const [list, sum] = await Promise.all([listRows(db, f, scope), wantSummary ? summary(db, f, scope) : Promise.resolve(undefined)])
    return res.status(200).json({
      tab: f.tab, from: f.from, to: f.to, rows: list.rows, next: list.next, summary: sum,
      failures_ready: list.failures_ready, account_wide: scope.accountWide, options,
    })
  } catch (e) {
    console.error('[message-logs] list failed:', (e as { message?: string })?.message)
    return res.status(500).json({ error: 'Failed to load the logs' })
  }
}
