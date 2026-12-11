// Per-campaign video counters (dashboard + API).
import type { DB } from '../server'

export async function campaignCounts(db: DB, ids: string[]) {
  const out = new Map<string, Record<string, number>>()
  if (!ids.length) return out
  const { data } = await db.from('ai_videos').select('campaign_id, status, views').in('campaign_id', ids).limit(100000)
  for (const v of (data || []) as { campaign_id: string; status: string; views: number }[]) {
    const c = out.get(v.campaign_id) || { total: 0, queued: 0, rendering: 0, ready: 0, sent: 0, failed: 0, viewed: 0 }
    c.total++
    if (v.status === 'queued') c.queued++
    else if (v.status === 'rendering') c.rendering++
    else if (v.status === 'ready' || v.status === 'sending') c.ready++
    else if (v.status === 'sent') c.sent++
    else if (v.status === 'failed') c.failed++
    if (v.views > 0) c.viewed++
    out.set(v.campaign_id, c)
  }
  return out
}
