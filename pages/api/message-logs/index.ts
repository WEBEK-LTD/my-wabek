// GET /api/message-logs — Dashboard → Logs and the mobile Logs screen.
//   ?tab=api|system|webhooks  &from=YYYY-MM-DD &to=YYYY-MM-DD (max 92 days, default last 7)
//   Days are those of &tz=<IANA zone>, else of the account; a full timestamp is that exact moment.
//   &status=success|pending|failed &channel= &instance_id= &source= (system) &api_key_id= (api)
//   &q=<phone digits> &cursor=<from the previous page> &summary=0 (skip the counts) &options=1
//   ?tab=email   &status=<bucket or queued|sent|delivered|opened|clicked|bounced|complained|unsubscribed|failed>
//                &campaign=<campaign id>|api|journey|other &q=<email / subject text>
//   ?tab=groups  &status=<bucket or pending|sent|delivered|read|failed> &target_type=group|channel
//                &target_id=<group / Channel id> &instance_id= &q=<group / Channel name or text>
//   The Email tab needs allow_email_marketing, Groups & Channels allow_wa_groups or
//   allow_wa_newsletters: else { feature_locked: true, feature }. options=1 also
//   returns features { email, groups, channels } and, on those tabs, channel_options.
// Read-only. Team members need "view" on Message logs; plan flag allow_message_logs.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import {
  filterOptions, listRows, logTimeZone, messageLogsAllowed, parseFilters, PLAN_LOCKED, scopeFor, seesWebhooks, summary, webhookRows,
} from '@/lib/message-logs/server'
import {
  channelFeatures, channelOptions, emailRows, emailSummary, FEATURE_LOCKED, groupRows, groupSummary, type ChannelFeatures,
} from '@/lib/message-logs/channels-server'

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
  try {
    const f = parseFilters(req.query as Record<string, unknown>, Date.now(), await logTimeZone(db, user.userId, req.query.tz))
    const scope = await scopeFor(db, user)
    const wantSummary = req.query.summary !== '0' && !f.cursor
    const wantOptions = req.query.options === '1'
    const channelTab = f.tab === 'email' || f.tab === 'groups'
    let features: ChannelFeatures | undefined
    if (wantOptions || channelTab) {
      try { features = await channelFeatures(user.userId) } catch {
        // The API / System / Webhooks tabs keep working without the channel flags.
        if (channelTab) return res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
      }
    }
    const options = wantOptions ? { ...(await filterOptions(db, scope)), features } : undefined
    if ((f.tab === 'email' || f.tab === 'groups') && features) {
      const base = { tab: f.tab, from: f.from, to: f.to, account_wide: scope.accountWide, options }
      if (f.tab === 'email' ? !features.email : !features.groups && !features.channels) {
        return res.status(200).json({ ...base, rows: [], next: null, ...FEATURE_LOCKED[f.tab] })
      }
      const channel_options = wantOptions ? await channelOptions(db, scope, features) : undefined
      if (f.tab === 'email') {
        const [list, sum] = await Promise.all([emailRows(db, f, scope), wantSummary ? emailSummary(db, f, scope) : Promise.resolve(undefined)])
        return res.status(200).json({ ...base, rows: list.rows, next: list.next, summary: sum, ready: list.ready, channel_options })
      }
      const [list, sum] = await Promise.all([groupRows(db, f, scope, features), wantSummary ? groupSummary(db, f, scope, features) : Promise.resolve(undefined)])
      return res.status(200).json({ ...base, rows: list.rows, next: list.next, summary: sum, ready: list.ready, channel_options })
    }
    if (f.tab === 'webhooks') {
      const w = await webhookRows(db, f, scope)
      return res.status(200).json({ tab: f.tab, from: f.from, to: f.to, rows: w.rows, next: w.next, summary: wantSummary ? w.summary : undefined, account_wide: seesWebhooks(scope), options })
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
