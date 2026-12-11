import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { dailyCap } from '@/lib/wa-groups/core'
import { usedToday, waServerConfigured, waWebInstances } from '@/lib/wa-groups/server'
import { GROUP_COLS } from '@/lib/wa-groups/api'

// GET /api/wa-groups?instance_id= — the WhatsApp Web numbers, the selected
// number's groups (most recent activity first) and today's sending budget.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: ['allow_wa_groups', 'allow_wa_newsletters'] })
  if (!ctx) return
  try {
    const instances = await waWebInstances(ctx.db, ctx.ownerId, ctx.actorId)
    const wanted = typeof req.query.instance_id === 'string' ? req.query.instance_id : ''
    const selected = instances.find(i => i.id === wanted) || instances.find(i => i.status === 'connected') || instances[0] || null
    const base = {
      instances, instance_id: selected?.id || null, server_configured: waServerConfigured(),
      features: { groups: ctx.plan.features.allow_wa_groups, channels: ctx.plan.features.allow_wa_newsletters },
    }
    if (!selected || !ctx.plan.features.allow_wa_groups) {
      return res.status(200).json({ ...base, groups: [], stats: { groups: 0, unread: 0, used_today: 0, daily_cap: dailyCap() } })
    }
    const { data, error } = await ctx.db.from('wa_groups').select(GROUP_COLS)
      .eq('user_id', ctx.ownerId).eq('instance_id', selected.id).is('left_at', null)
      .order('last_message_at', { ascending: false, nullsFirst: false }).order('subject', { ascending: true }).limit(500)
    if (error) return chDbError(res, error, 'list groups')
    const groups = data || []
    return res.status(200).json({
      ...base, groups,
      stats: {
        groups: groups.length, unread: groups.reduce((n, g) => n + (Number(g.unread) || 0), 0),
        used_today: await usedToday(ctx.db, selected.id), daily_cap: dailyCap(),
      },
    })
  } catch (e) {
    return chDbError(res, e, 'overview')
  }
}
