import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { getAllowedInstances } from '@/lib/inbox-access'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/ai-crm/actions — the AI agent's transparency log, newest first.
 *   ?status=pending_review|done|failed|skipped|… &kind=reply|book|… &contact_id= &before=<ISO> &limit≤100
 * Rows of one agent turn share `run_id`; contact names come along for display.
 * Members limited to some numbers: turns on those numbers (a turn on another channel is logged
 * with the number whose agent answered, and names its conversation in the payload).
 */
const STATUSES = ['done', 'pending_review', 'approved', 'rejected', 'failed', 'skipped', 'expired']
const KINDS = ['reply', 'qualify', 'set_field', 'offer_slots', 'book', 'send_product', 'send_quote', 'payment_link', 'create_deal', 'advance_deal', 'handoff', 'blocked']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'ai_agent')
  if (!ctx) return
  try {
    const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(ctx.db.from('ai_agent_actions').select(innerContact('*', access)).eq('user_id', ctx.ownerId), access).order('created_at', { ascending: false }).limit(limit)
    if (allowed) q = q.in('instance_id', allowed).is('payload->>channel_conversation_id', null)
    const status = String(req.query.status || '')
    if (STATUSES.includes(status)) q = q.eq('status', status)
    const kind = String(req.query.kind || '')
    if (KINDS.includes(kind)) q = q.eq('kind', kind)
    if (isUuid(req.query.contact_id)) q = q.eq('contact_id', req.query.contact_id)
    const before = Date.parse(String(req.query.before || ''))
    if (Number.isFinite(before)) q = q.lt('created_at', new Date(before).toISOString())
    const rows = (check(await q) || []) as unknown as { contact_id: string | null; instance_id: string | null }[]
    const contactIds = Array.from(new Set(rows.map(r => r.contact_id).filter((x): x is string => !!x)))
    const { data: contacts } = contactIds.length ? await ctx.db.from('contacts').select('id, name, phone').eq('user_id', ctx.ownerId).in('id', contactIds) : { data: [] }
    const waiting = applyContactAccess(ctx.db.from('ai_agent_actions').select(innerContact('id', access), { count: 'exact', head: true }).eq('user_id', ctx.ownerId).eq('status', 'pending_review').eq('kind', 'reply'), access)
    const { count: pending } = await (allowed ? waiting.in('instance_id', allowed).is('payload->>channel_conversation_id', null) : waiting)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ actions: rows, contacts: contacts || [], pending_reviews: pending || 0, has_more: rows.length === limit })
  } catch (e) {
    return sendError(res, e)
  }
}
