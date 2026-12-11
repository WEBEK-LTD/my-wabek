import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { cleanAudience } from '@/lib/email-marketing/core'
import { RFM_BUCKETS } from '@/lib/email-marketing/rfm'
import { LIFECYCLE_STAGES, resolveAudience, rfmSummary } from '@/lib/email-marketing/server'

/**
 * GET  → choices for the audience picker: { segments, tags (most used), stages, rfm: {bucket: count}, with_email }
 * POST { audience } → { count, sample: [{ name, email }] } — the people a campaign would reach now
 *       (valid email, not opted out, not blocked, not suppressed).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing', write: false })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'POST') {
      const spec = cleanAudience((req.body || {}).audience, LIFECYCLE_STAGES, RFM_BUCKETS)
      const people = await resolveAudience(db, ownerId, spec)
      return res.status(200).json({ count: people.length, sample: people.slice(0, 5).map(p => ({ name: p.name, email: p.email })) })
    }
    const [segs, tagRows, withEmail, rfm] = await Promise.all([
      db.from('contact_segments').select('id, name, contact_count').eq('user_id', ownerId).order('name').limit(200),
      db.from('contacts').select('tags').eq('user_id', ownerId).not('tags', 'eq', '{}').order('created_at', { ascending: false }).limit(3000),
      db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).not('email', 'is', null).eq('opted_out', false).eq('is_blocked', false),
      rfmSummary(db, ownerId),
    ])
    if (segs.error) throw segs.error
    const freq = new Map<string, number>()
    for (const r of tagRows.data || []) for (const t of (r.tags as string[] | null) || []) freq.set(t, (freq.get(t) || 0) + 1)
    const tags = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 60).map(([tag, count]) => ({ tag, count }))
    return res.status(200).json({ segments: segs.data || [], tags, stages: LIFECYCLE_STAGES, rfm, with_email: withEmail.count || 0 })
  } catch (e) { return chDbError(res, e, 'audience') }
}
