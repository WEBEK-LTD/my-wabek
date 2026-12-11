// Lead score: engagement signals of a contact → score (lib/crm/core.ts rules)
// stored on contacts.lead_score / lead_score_breakdown. Server-only.
import { isMissingDbObject } from '@/lib/db-compat'
import { computeLeadScore, sanitizeScoreRules, type EngagementSignals, type ScoreResult, type ScoreRules } from './core'
import type { DB } from './server'

const DAY = 86400_000

export async function loadScoreRules(db: DB, ownerId: string): Promise<ScoreRules> {
  const { data, error } = await db.from('crm_settings').select('scoring').eq('user_id', ownerId).maybeSingle()
  if (error && !isMissingDbObject(error)) throw error
  return sanitizeScoreRules(data?.scoring)
}

interface ContactRow { id: string; phone: string; email: string | null; lifecycle_stage?: string | null; opted_out?: boolean | null; is_blocked?: boolean | null }

/** Engagement counts of one contact (5 small head/count queries). */
export async function engagementSignals(db: DB, ownerId: string, c: ContactRow, now = new Date()): Promise<EngagementSignals> {
  const d30 = new Date(now.getTime() - 30 * DAY).toISOString()
  const d90 = new Date(now.getTime() - 90 * DAY).toISOString()
  const msgs = () => db.from('messages').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('contact_id', c.id)
  const [inbound, last, reads, orders, clicks, ai] = await Promise.all([
    msgs().eq('direction', 'inbound').gte('created_at', d30),
    db.from('messages').select('created_at').eq('user_id', ownerId).eq('contact_id', c.id).eq('direction', 'inbound')
      .order('created_at', { ascending: false }).limit(1),
    msgs().not('campaign_id', 'is', null).eq('status', 'read').gte('created_at', d30),
    msgs().eq('direction', 'outbound').eq('meta->>source', 'notification').gte('created_at', d90),
    db.from('link_clicks').select('id, tracked_links!inner(user_id)', { count: 'exact', head: true })
      .eq('tracked_links.user_id', ownerId).eq('contact_phone', c.phone).gte('clicked_at', d30),
    // CRM AI buying intent (migration 222); missing table → no signal.
    db.from('ai_conversation_insights').select('intent').eq('user_id', ownerId).eq('contact_id', c.id).maybeSingle(),
  ])
  return {
    inbound30d: inbound.count || 0,
    lastInboundAt: (last.data?.[0]?.created_at as string | undefined) || null,
    campaignReads30d: reads.count || 0,
    storeOrders90d: orders.error ? 0 : orders.count || 0,
    linkClicks30d: clicks.error ? 0 : clicks.count || 0,
    hasEmail: !!c.email,
    lifecycle: c.lifecycle_stage || 'lead',
    optedOut: !!c.opted_out,
    blocked: !!c.is_blocked,
    aiIntent: ai.error ? null : ((ai.data as { intent?: EngagementSignals['aiIntent'] } | null)?.intent ?? null),
  }
}

/** Recompute and store one contact's score. Throws on DB errors. */
export async function rescoreContact(db: DB, ownerId: string, c: ContactRow, rules?: ScoreRules): Promise<ScoreResult & { signals: EngagementSignals }> {
  const r = rules || await loadScoreRules(db, ownerId)
  const signals = await engagementSignals(db, ownerId, c)
  const result = computeLeadScore(signals, r)
  const { error } = await db.from('contacts')
    .update({ lead_score: result.score, lead_score_breakdown: result.breakdown, lead_score_updated_at: new Date().toISOString() })
    .eq('id', c.id).eq('user_id', ownerId)
  if (error) throw error
  return { ...result, signals }
}
