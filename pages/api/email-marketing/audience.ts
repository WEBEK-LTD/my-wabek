import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { cleanAudience, type AudienceSpec } from '@/lib/email-marketing/core'
import { RFM_BUCKETS } from '@/lib/email-marketing/rfm'
import { LIFECYCLE_STAGES, resolveAudience, rfmSummary, type DB } from '@/lib/email-marketing/server'
import { applyAccess, ownAudience, recordAccess, type RecordAccess } from '@/lib/governance/scope'
import { selectAll } from '@/lib/reports/server'
import { countSegments } from '@/lib/segments'

const MAX_TAGS = 500

/** Tags with their number of contacts, most used first. A member with limited access counts the contacts they may open. */
async function tagCounts(db: DB, ownerId: string, access: RecordAccess): Promise<{ tag: string; count: number }[]> {
  if (!access.limited) {
    const { data, error } = await db.rpc('contact_tag_counts', { p_owner: ownerId, p_limit: MAX_TAGS })
    if (error) throw error
    return ((data || []) as { tag: string; count: number }[]).map(r => ({ tag: r.tag, count: Number(r.count) || 0 }))
  }
  const rows = await selectAll<{ tags: string[] | null }>(applyAccess(db.from('contacts').select('id, tags').eq('user_id', ownerId).not('tags', 'eq', '{}'), access, 'contact').order('id'))
  const freq = new Map<string, number>()
  for (const r of rows) for (const t of Array.from(new Set(r.tags || []))) freq.set(t, (freq.get(t) || 0) + 1)
  return Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, MAX_TAGS).map(([tag, count]) => ({ tag, count }))
}

/**
 * GET  → choices for the audience picker: { segments, tags (all, most used first, up to 500), stages, rfm: {bucket: count}, with_email }
 * POST { audience } → { count, sample: [{ name, email }] } — the people a campaign would reach now
 *       (valid email, not opted out, not blocked, not suppressed).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing', write: false })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const spec = ownAudience(access, cleanAudience((req.body || {}).audience, LIFECYCLE_STAGES, RFM_BUCKETS))
      const people = await resolveAudience(db, ownerId, spec)
      return res.status(200).json({ count: people.length, sample: people.slice(0, 5).map(p => ({ name: p.name, email: p.email })) })
    }
    const [segs, tags, people, rfm] = await Promise.all([
      db.from('contact_segments').select('id, name, contact_count, conditions, operator').eq('user_id', ownerId).order('name').limit(200),
      tagCounts(db, ownerId, access),
      // The number a campaign to "all contacts" reaches.
      resolveAudience(db, ownerId, ownAudience<AudienceSpec>(access, { type: 'all' })),
      rfmSummary(db, ownerId, access),
    ])
    if (segs.error) throw segs.error
    if (access.limited) await countSegments(ownerId, segs.data || [], access)
    return res.status(200).json({ segments: (segs.data || []).map(s => ({ id: s.id, name: s.name, contact_count: s.contact_count })), tags, stages: LIFECYCLE_STAGES, rfm, with_email: people.length })
  } catch (e) { return chDbError(res, e, 'audience') }
}
