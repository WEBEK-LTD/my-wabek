import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { GROUP_COLS, loadGroup } from '@/lib/wa-groups/api'

// PATCH /api/wa-groups/:id { inbox_enabled } — keep (or stop keeping) this group's messages in the group inbox.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups', write: true })
  if (!ctx) return
  const group = await loadGroup(ctx, res, req.query.id)
  if (!group) return
  const on = req.body?.inbox_enabled
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'inbox_enabled must be true/false' })
  const { data, error } = await ctx.db.from('wa_groups').update({ inbox_enabled: on, updated_at: new Date().toISOString() })
    .eq('id', group.id).eq('user_id', ctx.ownerId).select(GROUP_COLS).single()
  if (error) return chDbError(res, error, 'update group')
  return res.status(200).json({ group: data })
}
