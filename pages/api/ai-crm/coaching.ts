import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { accountPeople } from '@/lib/crm/server'
import { getAllowedInstances } from '@/lib/inbox-access'

/**
 * GET /api/ai-crm/coaching?days=30&agent_id= — reply quality scores (internal only).
 * Managers (owner / team admin) see every agent; other members only their own scores.
 * Members limited to some numbers: replies on those numbers only (the rows quote the chat).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, ['ai_agent', 'inbox'])
  if (!ctx) return
  try {
    const manager = !ctx.user.actualUserId || ctx.user.memberRole === 'admin'
    const days = Math.min(90, Math.max(1, parseInt(String(req.query.days || '30'), 10) || 30))
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const agent = manager ? (isUuid(req.query.agent_id) ? req.query.agent_id : null) : ctx.actorId
    const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
    let q = ctx.db.from('ai_reply_scores').select(`id, agent_id, message_id, contact_id, inbound_excerpt, reply_excerpt, response_seconds, speed_score, tone_score, accuracy_score, upsell_missed, overall, coaching, flags, created_at${allowed ? ', messages!inner(instance_id)' : ''}`)
      .eq('user_id', ctx.ownerId).gte('created_at', since).order('created_at', { ascending: false }).limit(50)
    if (agent) q = q.eq('agent_id', agent)
    if (allowed) q = q.in('messages.instance_id', allowed)
    const [recent, totals, people] = await Promise.all([
      q,
      ctx.db.rpc('ai_coaching_totals', { p_user: ctx.ownerId, p_since: since, p_agent: agent, p_instances: allowed }),
      accountPeople(ctx.db, ctx.ownerId),
    ])
    const agents = ((check(totals) || []) as { agent_id: string; overall: number | null }[])
      .map(a => ({ ...a, name: people.find(p => p.id === a.agent_id)?.name || null }))
      .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      manager, days, access: ctx.access.features.coaching, enabled: ctx.settings.coaching_enabled && ctx.settings.enabled,
      agents, recent: check(recent) || [], people: manager ? people.map(p => ({ id: p.id, name: p.name })) : [],
    })
  } catch (e) {
    return sendError(res, e)
  }
}
