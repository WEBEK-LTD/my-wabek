// GET /api/message-logs/export — CSV of the filtered view (same query string as
// /api/message-logs, newest first, at most 5,000 rows). Columns are English
// keys; the failure reason column carries the reason key and the raw error.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { EXPORT_MAX_ROWS, listRows, messageLogsAllowed, parseFilters, PLAN_LOCKED, scopeFor, webhookRows } from '@/lib/message-logs/server'
import { toCsv } from '@/lib/message-logs/csv'
import { channelFeatures, emailRows, FEATURE_LOCKED, groupRows } from '@/lib/message-logs/channels-server'

export const config = { maxDuration: 26 }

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
  const f = parseFilters({ ...req.query, cursor: undefined } as Record<string, unknown>)
  try {
    const scope = await scopeFor(db, user)
    let header: string[]
    const lines: unknown[][] = []
    const toCursor = (c: string | null) => (c ? { at: c.split('|')[0], id: c.split('|')[1] } : null)
    if (f.tab === 'email' || f.tab === 'groups') {
      let feat
      try { feat = await channelFeatures(user.userId) } catch { return res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' }) }
      if (f.tab === 'email' ? !feat.email : !feat.groups && !feat.channels) return res.status(403).json(FEATURE_LOCKED[f.tab])
      let cursor = null as string | null
      if (f.tab === 'email') {
        header = ['time', 'to', 'name', 'origin', 'campaign', 'subject', 'status', 'failure_reason', 'error_code', 'error_message', 'sent_at', 'delivered_at', 'opened_at', 'clicked_at', 'bounced_at', 'complained_at', 'unsubscribed_at', 'opens', 'clicks', 'campaign_id', 'api_key_id', 'kind', 'id']
        do {
          const page = await emailRows(db, { ...f, cursor: toCursor(cursor) }, scope, 500)
          for (const r of page.rows) lines.push([r.created_at, r.to, r.name, r.origin, r.campaign_name, r.subject, r.status, r.reason, r.error_code, r.error_message, r.sent_at, r.delivered_at, r.opened_at, r.clicked_at, r.bounced_at, r.complained_at, r.unsubscribed_at, r.open_count, r.click_count, r.campaign_id, r.api_key_id, r.kind, r.id])
          cursor = page.next
        } while (cursor && lines.length < EXPORT_MAX_ROWS)
      } else {
        header = ['time', 'target_type', 'target', 'target_jid', 'number_id', 'content', 'media_type', 'status', 'failure_reason', 'error_code', 'error_message', 'send_job_id', 'kind', 'id']
        do {
          const page = await groupRows(db, { ...f, cursor: toCursor(cursor) }, scope, feat, 500)
          for (const r of page.rows) lines.push([r.created_at, r.target_type, r.target_name, r.target_jid, r.instance_id, r.content, r.media_type, r.status, r.reason, r.error_code, r.error_message, r.send_id, r.kind, r.id])
          cursor = page.next
        } while (cursor && lines.length < EXPORT_MAX_ROWS)
      }
    } else if (f.tab === 'webhooks') {
      header = ['time', 'event', 'status', 'attempts', 'http_status', 'error', 'target', 'delivered_at']
      let cursor = null as string | null
      do {
        const page = await webhookRows(db, { ...f, cursor: cursor ? { at: cursor.split('|')[0], id: cursor.split('|')[1] } : null }, scope, 500)
        for (const w of page.rows) lines.push([w.created_at, w.event, w.status, w.attempts, w.last_status, w.last_error, w.target, w.delivered_at])
        cursor = page.next
      } while (cursor && lines.length < EXPORT_MAX_ROWS)
    } else {
      header = ['time', 'to', 'contact', 'channel', 'number_id', 'source', 'status', 'raw_status', 'failure_reason', 'error_code', 'error_message', 'content', 'campaign_id', 'api_key_id', 'endpoint', 'http_status', 'kind', 'id']
      let cursor = null as string | null
      do {
        const page = await listRows(db, { ...f, cursor: cursor ? { at: cursor.split('|')[0], id: cursor.split('|')[1] } : null }, scope, 500)
        for (const r of page.rows) lines.push([r.created_at, r.to, r.contact?.name, r.channel, r.instance_id, r.source, r.status, r.raw_status, r.reason, r.error_code, r.error_message, r.content, r.campaign_id, r.api_key_id, r.endpoint, r.http_status, r.kind, r.id])
        cursor = page.next
      } while (cursor && lines.length < EXPORT_MAX_ROWS)
    }
    const csv = toCsv(header, lines.slice(0, EXPORT_MAX_ROWS))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="wabek-logs-${f.tab}-${f.from.slice(0, 10)}-${f.to.slice(0, 10)}.csv"`)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).send(csv)
  } catch (e) {
    console.error('[message-logs] export failed:', (e as { message?: string })?.message)
    return res.status(500).json({ error: 'Failed to export the logs' })
  }
}
