// Counters of AI video campaigns and templates (dashboard + app), added up in the database.
import { check, type DB } from '../server'
import { campaignActions, type CampaignAction, type CampaignStatus } from './sending'

const COUNTS = { total: 0, queued: 0, rendering: 0, ready: 0, /** Ready, and nobody asked to send them. */ unsent: 0, sent: 0, failed: 0, viewed: 0 }
export type CampaignCounts = typeof COUNTS

const numbers = <T extends Record<string, number>>(zero: T, row: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(zero).map(k => [k, Number(row[k]) || 0])) as T

/** Campaign rows with their counters and the buttons that make sense now. */
export async function withCounts<C extends { id: string; status: CampaignStatus }>(db: DB, userId: string, rows: C[]): Promise<(C & { counts: CampaignCounts; actions: CampaignAction[] })[]> {
  const data = rows.length ? check(await db.rpc('ai_video_campaign_counts', { p_user: userId, p_campaigns: rows.map(r => r.id) })) as Record<string, unknown>[] | null : []
  const by = new Map((data || []).map(d => [d.campaign_id, d]))
  return rows.map(r => {
    const counts = numbers(COUNTS, by.get(r.id) || {})
    return { ...r, counts, actions: campaignActions(r.status, counts.unsent) }
  })
}

const STATS = { videos: 0, sent: 0, viewed: 0 }

export async function templateStats(db: DB, userId: string, ids: string[]): Promise<(id: string) => typeof STATS> {
  const data = ids.length ? check(await db.rpc('ai_video_template_stats', { p_user: userId, p_templates: ids })) as Record<string, unknown>[] | null : []
  const by = new Map((data || []).map(d => [d.template_id, d]))
  return id => numbers(STATS, by.get(id) || {})
}
