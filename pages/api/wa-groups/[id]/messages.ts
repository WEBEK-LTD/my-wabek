import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { cleanSendInput } from '@/lib/wa-groups/core'
import { recordGroupFailures, sendToGroup } from '@/lib/wa-groups/server'
import { SEND_ERRORS, loadGroup } from '@/lib/wa-groups/api'

const PAGE = 50

// GET  /api/wa-groups/:id/messages[?before=<ISO>] — oldest → newest; opening the thread marks it read.
// POST /api/wa-groups/:id/messages { text, media_url?, media_type?, media_mime_type?, media_filename? } — reply in the group.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups' })
  if (!ctx) return
  const group = await loadGroup(ctx, res, req.query.id)
  if (!group) return
  try {
    if (req.method === 'GET') {
      const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null
      let q = ctx.db.from('wa_group_messages')
        .select('id, wa_message_id, direction, sender_phone, sender_name, type, content, media_url, media_mime_type, media_filename, status, sent_by, created_at')
        .eq('group_id', group.id).eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(PAGE + 1)
      if (before) q = q.lt('created_at', before)
      const { data, error } = await q
      if (error) return chDbError(res, error, 'messages')
      const rows = data || []
      if (!before && Number(group.unread) > 0) await ctx.db.from('wa_groups').update({ unread: 0 }).eq('id', group.id)
      return res.status(200).json({ group: { ...group, unread: 0 }, messages: rows.slice(0, PAGE).reverse(), has_more: rows.length > PAGE })
    }
    const body = (req.body || {}) as Record<string, unknown>
    const input = cleanSendInput(body)
    if ('error' in input) {
      await recordGroupFailures(ctx.db, [{ userId: ctx.ownerId, groupId: group.id, instanceId: group.instance_id, input: { text: typeof body.text === 'string' ? body.text.slice(0, 4096) : '' }, sentBy: ctx.actorId, error: input.error }])
      return res.status(400).json({ error: input.error, code: input.error })
    }
    const r = await sendToGroup(ctx.db, { group, input, sentBy: ctx.actorId })
    if (!r.ok) return res.status(SEND_ERRORS[r.error] || 502).json({ error: r.error, code: r.error })
    const { data: msg } = await ctx.db.from('wa_group_messages').select('*').eq('id', r.id).maybeSingle()
    return res.status(201).json({ message: msg })
  } catch (e) {
    return chDbError(res, e, 'group messages')
  }
}
