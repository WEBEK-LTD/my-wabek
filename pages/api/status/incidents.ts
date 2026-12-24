import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { pick } from '@/lib/security'
import { logAction, getClientIp } from '@/lib/middleware'
import { queueStatusMail } from '@/lib/status-notify'
import { kickCronRoute } from '@/lib/cron-kick'

const STATUSES = ['investigating', 'identified', 'monitoring', 'resolved']
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function validate(body: Record<string, unknown>, partial: boolean): string | null {
  if (!partial || body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) return 'title required'
    if (body.title.length > 300) return 'title too long'
  }
  if (body.status !== undefined && body.status !== null && !STATUSES.includes(String(body.status))) return 'Invalid status'
  if (!partial || body.incident_date !== undefined) {
    if (typeof body.incident_date !== 'string' || !DATE_RE.test(body.incident_date)) return 'incident_date (YYYY-MM-DD) required'
  }
  if (body.duration !== undefined && body.duration !== null && (typeof body.duration !== 'string' || body.duration.length > 100)) return 'Invalid duration'
  return null
}

/** Starts telling the subscribers; the job goes on by itself. null = the incident is saved, but the mailing could not be started. */
async function notifySubscribers(incidentId: string, change: 'created' | 'updated') {
  try {
    const { total } = await queueStatusMail(incidentId, change)
    if (total) await kickCronRoute('/api/status/notify', {}, 1000)
    return { total }
  } catch (e) {
    console.error('[status/incidents] notify failed:', (e as Error)?.message)
    return null
  }
}

const PUBLIC_COLUMNS = 'id, title, status, duration, incident_date, created_at, updated_at'
const MAIL_COLUMNS = 'notify_change, notify_total, notify_sent, notify_failed, notify_started_at, notify_finished_at'
/** The page draws this many days. */
const DAYS = 90
const AT_LEAST = 20

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    // ?manage=1 (admins): everything, with how the e-mails are going. Visitors: the days the
    // page draws and whatever is still open, and never fewer than the newest few.
    const manage = req.query.manage === '1'
    if (manage && !(await requireAdmin(req, res))) return
    const list = (columns: string) => db.from('status_incidents').select(columns)
      .order('incident_date', { ascending: false }).order('created_at', { ascending: false }).order('id')
    const from = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10)
    let r = await (manage ? list(`${PUBLIC_COLUMNS}, ${MAIL_COLUMNS}`) : list(PUBLIC_COLUMNS).or(`incident_date.gte.${from},status.neq.resolved`)).limit(1000)
    if (!manage && !r.error && (r.data || []).length < AT_LEAST) r = await list(PUBLIC_COLUMNS).limit(AT_LEAST)
    if (r.error) {
      console.error('[status/incidents] list error:', r.error.message)
      return res.status(500).json({ error: 'Failed to load incidents' })
    }
    return res.status(200).json({ incidents: r.data || [] })
  }

  const admin = await requireAdmin(req, res)
  if (!admin) return
  const body = (req.body || {}) as Record<string, unknown>
  // Subscribers are emailed unless the admin unticks "notify" (e.g. logging a past incident).
  const notify = body.notify !== false

  if (req.method === 'POST') {
    const err = validate(body, false)
    if (err) return res.status(400).json({ error: err })
    const { data, error } = await db.from('status_incidents').insert({
      title: String(body.title).trim(),
      status: (body.status as string) || 'resolved',
      duration: typeof body.duration === 'string' && body.duration.trim() ? body.duration.trim() : null,
      incident_date: body.incident_date,
    }).select().single()
    if (error) {
      console.error('[status/incidents] insert error:', error.message)
      return res.status(500).json({ error: 'Failed to create incident' })
    }
    await logAction({ userId: admin.userId, action: 'admin_create_incident', resource: 'status_incident', resourceId: data.id, details: { title: data.title, status: data.status, notify }, ipAddress: getClientIp(req) })
    const notified = notify ? await notifySubscribers(data.id, 'created') : null
    return res.status(200).json({ incident: data, notified })
  }

  if (req.method === 'PUT') {
    const { id } = body
    if (typeof id !== 'string' || !id) return res.status(400).json({ error: 'id required' })
    const err = validate(body, true)
    if (err) return res.status(400).json({ error: err })
    const fields = pick(body, ['title', 'status', 'duration', 'incident_date'])
    const { data: before } = await db.from('status_incidents').select('status').eq('id', id).maybeSingle()
    if (!before) return res.status(404).json({ error: 'Incident not found' })
    const { data, error } = await db.from('status_incidents').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id).select().single()
    if (error) {
      console.error('[status/incidents] update error:', error.message)
      return res.status(500).json({ error: 'Failed to update incident' })
    }
    await logAction({ userId: admin.userId, action: 'admin_update_incident', resource: 'status_incident', resourceId: id, details: { fields, notify }, ipAddress: getClientIp(req) })
    // Subscribers hear about status changes only (not typo fixes).
    const statusChanged = fields.status !== undefined && fields.status !== before.status
    const notified = notify && statusChanged ? await notifySubscribers(id, 'updated') : null
    return res.status(200).json({ success: true, incident: data, notified })
  }

  if (req.method === 'DELETE') {
    const { id } = body
    if (typeof id !== 'string' || !id) return res.status(400).json({ error: 'id required' })
    const { error } = await db.from('status_incidents').delete().eq('id', id)
    if (error) {
      console.error('[status/incidents] delete error:', error.message)
      return res.status(500).json({ error: 'Failed to delete incident' })
    }
    await logAction({ userId: admin.userId, action: 'admin_delete_incident', resource: 'status_incident', resourceId: id, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true })
  }

  return res.status(405).end()
}
