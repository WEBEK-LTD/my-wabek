import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { canPostToChannel, cleanSendInput } from '@/lib/wa-groups/core'
import { postToChannel, usableInstance } from '@/lib/wa-groups/server'
import { UUID_RE } from '@/lib/wa-groups/api'

// POST /api/wa-groups/newsletters/:id/posts { text, media_url?, media_type?: 'image'|'video', media_mime_type? }
// Posts an update to a WhatsApp Channel this number owns or administers.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_newsletters', write: true })
  if (!ctx) return
  const id = req.query.id
  if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id' })
  try {
    const { data: ch, error: cErr } = await ctx.db.from('wa_newsletters').select('id, instance_id, jid, role').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (cErr) return chDbError(res, cErr, 'load channel')
    const inst = ch ? await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, ch.instance_id) : null
    if (!ch || !inst) return res.status(404).json({ error: 'Channel not found' })
    if (!canPostToChannel(ch.role as string | null)) return res.status(409).json({ error: 'This number is not an admin of the channel', code: 'not_channel_admin' })
    if (inst.status !== 'connected') return res.status(409).json({ error: 'This number is not connected', code: 'not_connected' })
    const input = cleanSendInput((req.body || {}) as Record<string, unknown>)
    if ('error' in input) return res.status(400).json({ error: input.error, code: input.error })
    if (input.media_url && input.media_type !== 'image' && input.media_type !== 'video') return res.status(400).json({ error: 'Channels accept images and videos', code: 'invalid_media' })
    const r = await postToChannel(inst.id, ch.jid as string, input)
    const now = new Date().toISOString()
    const { data: post, error } = await ctx.db.from('wa_newsletter_posts').insert({
      user_id: ctx.ownerId, newsletter_id: ch.id, text: input.text, media_url: input.media_url, media_mime_type: input.media_mime_type,
      status: r.ok ? 'sent' : 'failed', wa_message_id: r.ok ? r.messageId : null, error: r.ok ? null : r.error, created_by: ctx.actorId,
    }).select('id, newsletter_id, text, media_url, status, error, created_at').single()
    if (error) return chDbError(res, error, 'save post')
    if (!r.ok) return res.status(r.error === 'not_connected' ? 409 : 502).json({ error: r.error, code: r.error, post })
    await ctx.db.from('wa_newsletters').update({ last_posted_at: now, updated_at: now }).eq('id', ch.id)
    return res.status(201).json({ post })
  } catch (e) {
    return chDbError(res, e, 'channel post')
  }
}
