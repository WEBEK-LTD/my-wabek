import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { UUID_RE } from '@/lib/wa-groups/api'

// POST /api/wa-groups/sends/:id { action: 'cancel' } — stops a send that is still going.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups', write: true })
  if (!ctx) return
  const id = req.query.id
  if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id' })
  if (req.body?.action !== 'cancel') return res.status(400).json({ error: 'Unknown action' })
  const { data, error } = await ctx.db.from('wa_group_sends')
    .update({ status: 'cancelled', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', ctx.ownerId).in('status', ['queued', 'sending']).select('id, status').maybeSingle()
  if (error) return chDbError(res, error, 'cancel send')
  if (!data) return res.status(404).json({ error: 'Nothing to cancel' })
  return res.status(200).json({ send: data })
}
