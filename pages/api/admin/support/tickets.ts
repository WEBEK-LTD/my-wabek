import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'

const STATUSES = ['open', 'pending', 'resolved', 'closed']
const PRIORITIES = ['low', 'normal', 'high', 'urgent']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  const { error: tableCheck } = await db.from('support_tickets').select('id').limit(1)
  if (tableCheck?.message?.includes('relation') || tableCheck?.message?.includes('schema cache')) {
    return res.status(503).json({ error: 'Support tables not found. Run migration 012_support_tickets.sql in Supabase SQL Editor.' })
  }

  // GET: one page of tickets (no messages: the opened ticket's thread comes
  // from /api/admin/support/messages).
  if (req.method === 'GET') {
    const { status } = req.query
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200)
    const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0)
    let q = db.from('support_tickets')
      .select('*, users(id,name,email,plan_id,created_at)', { count: 'exact' })
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit - 1)
    if (typeof status === 'string' && status !== 'all' && STATUSES.includes(status)) q = q.eq('status', status)
    const { data, error, count } = await q
    if (error) {
      console.error('[admin tickets] list failed:', error.message)
      return res.status(500).json({ error: 'Failed to load tickets' })
    }
    const total = count ?? null
    return res.status(200).json({
      tickets: data || [], total, limit, offset,
      hasMore: total !== null ? offset + (data?.length || 0) < total : (data?.length || 0) === limit,
    })
  }

  if (req.method === 'PUT') {
    const { id, status, priority } = req.body || {}
    if (typeof id !== 'string' || !id) return res.status(400).json({ error: 'id required' })
    if (status === undefined && priority === undefined) return res.status(400).json({ error: 'Nothing to update' })
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' })
    if (priority !== undefined && !PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' })
    const { error } = await db.from('support_tickets').update({
      updated_at: new Date().toISOString(),
      ...(status !== undefined ? { status } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(status === 'resolved' ? { resolved_at: new Date().toISOString() } : {}),
    }).eq('id', id)
    if (error) {
      console.error('[admin tickets] update failed:', error.message)
      return res.status(500).json({ error: 'Failed to update ticket' })
    }
    if (status !== undefined) {
      await logAction({ userId: admin.userId, action: 'admin_ticket_status', resource: 'support_ticket', resourceId: id, details: { status }, ipAddress: getClientIp(req) })
    }
    if (priority !== undefined) {
      await logAction({ userId: admin.userId, action: 'admin_ticket_priority', resource: 'support_ticket', resourceId: id, details: { priority }, ipAddress: getClientIp(req) })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).end()
}
