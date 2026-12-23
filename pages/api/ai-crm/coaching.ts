import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { avg } from '@/lib/ai-crm/core'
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
      .eq('user_id', ctx.ownerId).gte('created_at', since).order('created_at', { ascending: false }).limit(1000)
    if (agent) q = q.eq('agent_id', agent)
    if (allowed) q = q.in('messages.instance_id', allowed)
    const rows = (check(await q) || []) as unknown as { agent_id: string; overall: number | null; speed_score: number | null; tone_score: number | null; accuracy_score: number | null; upsell_missed: boolean; response_seconds: number | null }[]
    const people = await accountPeople(ctx.db, ctx.ownerId)
    const byAgent = new Map<string, typeof rows>()
    for (const r of rows) byAgent.set(r.agent_id, [...(byAgent.get(r.agent_id) || []), r])
    const agents = Array.from(byAgent.entries()).map(([id, list]) => ({
      agent_id: id, name: people.find(p => p.id === id)?.name || null,
      replies: list.length, overall: avg(list.map(x => x.overall)), speed: avg(list.map(x => x.speed_score)), tone: avg(list.map(x => x.tone_score)),
      accuracy: avg(list.map(x => x.accuracy_score)), upsell_missed: list.filter(x => x.upsell_missed).length,
      median_response_seconds: median(list.map(x => x.response_seconds)),
    })).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      manager, days, access: ctx.access.features.coaching, enabled: ctx.settings.coaching_enabled && ctx.settings.enabled,
      agents, recent: rows.slice(0, 50), people: manager ? people.map(p => ({ id: p.id, name: p.name })) : [],
    })
  } catch (e) {
    return sendError(res, e)
  }
}

function median(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === 'number').sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2)
}
