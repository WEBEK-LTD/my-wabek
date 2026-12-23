import type { NextApiRequest, NextApiResponse } from 'next'
import { ACCOUNT_SUSPENDED_ERROR } from '@/lib/auth'
import { isAccountSuspended } from '@/lib/account-state'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { canPostToChannel, cleanSendInput } from '@/lib/wa-groups/core'
import { groupErrorCode } from '@/lib/message-logs/reasons'
import { postToChannel, recordChannelPostFailure, usableInstance } from '@/lib/wa-groups/server'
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
    // Message logs: a refused post is stored as a failed post with its reason code.
    const body = (req.body || {}) as Record<string, unknown>
    const draft = { text: typeof body.text === 'string' ? body.text.slice(0, 4096) : '', media_url: typeof body.media_url === 'string' ? body.media_url.slice(0, 2000) : null }
    const refuse = async (status: number, code: string, error: string) => {
      await recordChannelPostFailure(ctx.db, { userId: ctx.ownerId, newsletterId: ch.id as string, input: draft, createdBy: ctx.actorId, error: code })
      return res.status(status).json({ error, code })
    }
    if (await isAccountSuspended(ctx.ownerId)) return refuse(403, ACCOUNT_SUSPENDED_ERROR.code, ACCOUNT_SUSPENDED_ERROR.error)
    if (!canPostToChannel(ch.role as string | null)) return refuse(409, 'not_channel_admin', 'This number is not an admin of the channel')
    if (inst.status !== 'connected') return refuse(409, 'not_connected', 'This number is not connected')
    const input = cleanSendInput(body)
    if ('error' in input) return refuse(400, input.error, input.error)
    if (input.media_url && input.media_type !== 'image' && input.media_type !== 'video') return refuse(400, 'invalid_media', 'Channels accept images and videos')
    const r = await postToChannel(inst.id, ch.jid as string, input)
    const now = new Date().toISOString()
    const row: Record<string, unknown> = {
      user_id: ctx.ownerId, newsletter_id: ch.id, text: input.text, media_url: input.media_url, media_mime_type: input.media_mime_type,
      status: r.ok ? 'sent' : 'failed', wa_message_id: r.ok ? r.messageId : null, error: r.ok ? null : (r.detail || r.error).slice(0, 500), created_by: ctx.actorId,
      ...(r.ok ? {} : { error_code: groupErrorCode(r.error, r.detail).slice(0, 60) }),
    }
    let ins = await ctx.db.from('wa_newsletter_posts').insert(row).select('id, newsletter_id, text, media_url, status, error, created_at').single()
    if (ins.error && 'error_code' in row && /error_code/.test(ins.error.message || '')) {
      delete row.error_code // before migration 388
      ins = await ctx.db.from('wa_newsletter_posts').insert(row).select('id, newsletter_id, text, media_url, status, error, created_at').single()
    }
    const { data: post, error } = ins
    if (error) return chDbError(res, error, 'save post')
    if (!r.ok) return res.status(r.error === 'not_connected' ? 409 : 502).json({ error: r.error, code: r.error, post })
    await ctx.db.from('wa_newsletters').update({ last_posted_at: now, updated_at: now }).eq('id', ch.id)
    return res.status(201).json({ post })
  } catch (e) {
    return chDbError(res, e, 'channel post')
  }
}
