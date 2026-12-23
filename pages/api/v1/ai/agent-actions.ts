import type { NextApiRequest, NextApiResponse } from 'next'
import { v1AiAuth } from '@/lib/ai-crm/api-v1'
import { sendError } from '@/lib/ai-crm/server'
import { apiRecordAccess, applyContactAccess, innerContact } from '@/lib/governance/scope'

/**
 * GET /api/v1/ai/agent-actions?since=<ISO>&status=&kind=&contact_id=&limit≤200
 * The AI sales agent's transparency log (replies, questions, bookings, quotes, payment
 * links, deal changes, hand-offs), newest first.
 */
const STATUSES = ['done', 'pending_review', 'approved', 'rejected', 'failed', 'skipped', 'expired']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await v1AiAuth(req, res, '/api/v1/ai/agent-actions', 'agent')
  if (!ctx) return
  try {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100))
    const access = await apiRecordAccess(ctx.auth)
    let q = applyContactAccess(ctx.db.from('ai_agent_actions').select(innerContact('id, run_id, instance_id, contact_id, kind, status, payload, result, reason, confidence, reply_text, error, reviewed_by, reviewed_at, created_at', access))
      .eq('user_id', ctx.userId), access).order('created_at', { ascending: false }).limit(limit)
    if (ctx.instances) q = q.in('instance_id', ctx.instances).is('payload->>channel_conversation_id', null)
    const since = Date.parse(String(req.query.since || ''))
    if (Number.isFinite(since)) q = q.gte('created_at', new Date(since).toISOString())
    if (STATUSES.includes(String(req.query.status))) q = q.eq('status', String(req.query.status))
    if (typeof req.query.kind === 'string' && /^[a-z_]{2,20}$/.test(req.query.kind)) q = q.eq('kind', req.query.kind)
    if (typeof req.query.contact_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.contact_id)) q = q.eq('contact_id', req.query.contact_id)
    const { data, error } = await q
    if (error) throw error
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return res.status(200).json({ actions: ((data || []) as any[]).map(({ contacts, ...action }) => action) })
  } catch (e) {
    return sendError(res, e)
  }
}
