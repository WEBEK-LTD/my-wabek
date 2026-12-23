import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { cleanBlocks, defaultBlock } from '@/lib/email-marketing/blocks'
import { campaignStats, EMPTY_STATS, loadSettings, readyToSend, sentThisMonth } from '@/lib/email-marketing/server'
import type { AudienceSpec } from '@/lib/email-marketing/core'
import { ownAudience, recordAccess } from '@/lib/governance/scope'

const LIST_FIELDS = 'id, name, subject, status, scheduled_at, started_at, completed_at, total, last_error, language, created_at, updated_at'

/**
 * GET  /api/email-marketing/campaigns → { campaigns (with stats), usage, ready, suppressed }
 * POST /api/email-marketing/campaigns { name? } → { campaign } (a draft with starter blocks)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('email_mkt_campaigns').select(LIST_FIELDS).eq('user_id', ownerId).is('deleted_at', null).order('created_at', { ascending: false }).limit(200)
      if (error) throw error
      const rows = data || []
      const [stats, settings, sent, sup] = await Promise.all([
        rows.length ? campaignStats(db, ownerId, rows.map(r => r.id as string)) : Promise.resolve(new Map()),
        loadSettings(db, ownerId),
        sentThisMonth(db, ownerId),
        db.from('email_mkt_suppressions').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
      ])
      if (sup.error) throw sup.error
      return res.status(200).json({
        campaigns: rows.map(r => ({ ...r, stats: stats.get(r.id as string) || EMPTY_STATS })),
        usage: { sent_this_month: sent, limit: ctx.plan.limits.max_email_sends_month },
        ready: readyToSend(settings),
        provider_set: !!settings?.provider_config?.provider,
        suppressed: sup.count || 0,
      })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const settings = await loadSettings(db, ownerId)
    const name = (typeof b.name === 'string' && b.name.trim() ? b.name.trim() : 'Untitled campaign').slice(0, 120)
    const heading = defaultBlock('heading'); const text = defaultBlock('text'); const button = defaultBlock('button', settings?.brand_color)
    const { data, error } = await db.from('email_mkt_campaigns').insert({
      user_id: ownerId, name, subject: '', language: settings?.default_language || 'en',
      blocks: cleanBlocks([heading, text, button]), audience: ownAudience<AudienceSpec>(await recordAccess(ctx.user), { type: 'all' }), created_by: ctx.actorId,
    }).select('*').single()
    if (error) throw error
    return res.status(201).json({ campaign: data })
  } catch (e) { return chDbError(res, e, 'campaigns') }
}
