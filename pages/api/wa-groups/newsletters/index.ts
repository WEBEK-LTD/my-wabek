import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { parseChannelRef } from '@/lib/wa-groups/core'
import { lookupChannel, usableInstance } from '@/lib/wa-groups/server'
import { UUID_RE, isWaServerError, waServerError } from '@/lib/wa-groups/api'

const COLS = 'id, instance_id, jid, name, description, invite, subscribers, role, last_posted_at, created_at'

// WhatsApp Channels (newsletters) the number administers.
//   GET    ?instance_id=            → channels + their last 10 posts
//   POST   { instance_id, ref }     → add by link (whatsapp.com/channel/…), invite code or …@newsletter jid;
//                                    POST { id, refresh: true } re-reads name / followers / role
//   DELETE ?id=                     → forget the channel here (nothing changes on WhatsApp)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_newsletters' })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, req.query.instance_id)
      if (!inst) return res.status(200).json({ channels: [] })
      const { data, error } = await ctx.db.from('wa_newsletters').select(COLS).eq('user_id', ctx.ownerId).eq('instance_id', inst.id).order('created_at', { ascending: true })
      if (error) return chDbError(res, error, 'list channels')
      const ids = (data || []).map(c => c.id as string)
      const posts = await Promise.all(ids.map(id => ctx.db.from('wa_newsletter_posts').select('id, newsletter_id, text, media_url, status, error, created_at')
        .eq('user_id', ctx.ownerId).eq('newsletter_id', id).order('created_at', { ascending: false }).limit(10)))
      const failed = posts.find(p => p.error)
      if (failed) return chDbError(res, failed.error, 'channel posts')
      return res.status(200).json({ channels: (data || []).map((c, i) => ({ ...c, posts: posts[i].data || [] })) })
    }
    if (req.method === 'DELETE') {
      const id = req.query.id
      if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id' })
      const { data: row } = await ctx.db.from('wa_newsletters').select('id, instance_id').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
      if (!row || !(await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, row.instance_id))) return res.status(404).json({ error: 'Channel not found' })
      const { error } = await ctx.db.from('wa_newsletters').delete().eq('id', id).eq('user_id', ctx.ownerId)
      if (error) return chDbError(res, error, 'delete channel')
      return res.status(200).json({ ok: true })
    }
    const b = (req.body || {}) as Record<string, unknown>
    let instanceId = b.instance_id
    let ref: ReturnType<typeof parseChannelRef> = null
    if (b.refresh === true) {
      if (typeof b.id !== 'string' || !UUID_RE.test(b.id)) return res.status(400).json({ error: 'Invalid id' })
      const { data: row } = await ctx.db.from('wa_newsletters').select('instance_id, jid').eq('id', b.id).eq('user_id', ctx.ownerId).maybeSingle()
      if (!row) return res.status(404).json({ error: 'Channel not found' })
      instanceId = row.instance_id; ref = { jid: row.jid as string }
    } else ref = parseChannelRef(b.ref)
    if (!ref) return res.status(400).json({ error: 'Paste the channel link (whatsapp.com/channel/…)', code: 'invalid_channel' })
    const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, instanceId)
    if (!inst) return res.status(404).json({ error: 'Number not found', code: 'instance_not_found' })
    if (inst.status !== 'connected') return res.status(409).json({ error: 'This number is not connected', code: 'not_connected' })
    let meta
    try { meta = await lookupChannel(inst.id, ref) } catch (e) { return isWaServerError(e) ? waServerError(res, e) : chDbError(res, e, 'channel lookup') }
    if (!meta) return res.status(404).json({ error: 'Channel not found', code: 'channel_not_found' })
    const { data, error } = await ctx.db.from('wa_newsletters').upsert({
      user_id: ctx.ownerId, instance_id: inst.id, jid: meta.jid, name: meta.name, description: meta.description,
      invite: meta.invite, subscribers: meta.subscribers, role: meta.role, updated_at: new Date().toISOString(),
    }, { onConflict: 'instance_id,jid' }).select(COLS).single()
    if (error) return chDbError(res, error, 'save channel')
    return res.status(200).json({ channel: { ...data, posts: [] } })
  } catch (e) {
    return chDbError(res, e, 'channels')
  }
}
