import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError, underLimit } from '@/lib/channels/plan'
import { ChannelError, accountIdFor, countAccounts, publicAccount, restoreConversations } from '@/lib/channels/accounts'
import { dropPendingPages, loadPendingPages } from '@/lib/channels/meta-pending'
import { metaErrorText, subscribeMetaPage } from '@/lib/channels/providers/meta'
import { newWebhookToken, sealSecrets, type ChannelAccount } from '@/lib/channels/server'

// Picker after the Meta OAuth callback.
//   GET  ?key=  → { pages: [{ id, name, picture, instagram, connected: { messenger, instagram }, broken: { … } }], places }
//        broken = connected and not working ("Needs attention"); places = accounts the plan still allows (-1: no limit)
//   POST { key, items: [{ page_id, messenger: bool, instagram: bool }] }
//        → subscribes each Page to the app and creates / refreshes the accounts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_omnichannel', write: req.method !== 'GET' })
  if (!ctx) return
  const { db, ownerId } = ctx
  const key = req.method === 'GET' ? req.query.key : req.body?.key

  if (req.method === 'GET') {
    const pages = await loadPendingPages(key, ownerId)
    if (!pages) return res.status(404).json({ error: 'expired', code: 'expired' })
    const { data, error } = await db.from('channel_accounts').select('channel, external_id, status').eq('user_id', ownerId).eq('provider', 'meta')
    if (error) return chDbError(res, error, 'meta pages')
    const have = new Map((data || []).map(r => [`${r.channel}:${r.external_id}`, r.status as string]))
    const max = ctx.plan.limits.max_channel_accounts
    let places = -1
    if (max >= 0) { try { places = Math.max(0, max - await countAccounts(db, ownerId)) } catch (e) { return chDbError(res, e, 'meta count') } }
    return res.status(200).json({
      pages: pages.map(p => ({
        id: p.id, name: p.name, picture: p.picture, instagram: p.instagram,
        connected: { messenger: have.has(`messenger:${p.id}`), instagram: !!p.instagram && have.has(`instagram:${p.instagram.id}`) },
        broken: { messenger: have.get(`messenger:${p.id}`) === 'error', instagram: !!p.instagram && have.get(`instagram:${p.instagram.id}`) === 'error' },
      })),
      places,
    })
  }

  if (req.method === 'POST') {
    const pages = await loadPendingPages(key, ownerId, true)
    if (!pages) return res.status(404).json({ error: 'expired', code: 'expired' })
    const items = Array.isArray(req.body?.items) ? (req.body.items as { page_id?: unknown; messenger?: unknown; instagram?: unknown }[]).slice(0, 50) : []
    const { data: existing } = await db.from('channel_accounts').select('id, channel, external_id, status').eq('user_id', ownerId).eq('provider', 'meta')
    const have = new Map((existing || []).map(r => [`${r.channel}:${r.external_id}`, r.id as string]))
    const paused = new Set((existing || []).filter(r => r.status === 'disabled').map(r => r.id as string))
    let used: number
    try { used = await countAccounts(db, ownerId) } catch (e) { return chDbError(res, e, 'meta count') }
    const max = ctx.plan.limits.max_channel_accounts
    const created: ChannelAccount[] = []
    const failed: { page_id: string; error: string }[] = [] // error: plan_limit, connected_elsewhere, save_failed or Meta's text

    for (const it of items) {
      const page = pages.find(p => p.id === String(it.page_id || ''))
      if (!page || !page.access_token) continue
      const wanted: ('messenger' | 'instagram')[] = []
      if (it.messenger === true) wanted.push('messenger')
      if (it.instagram === true && page.instagram) wanted.push('instagram')
      if (!wanted.length) continue
      try { await subscribeMetaPage(page.id, page.access_token) } catch (e) { failed.push({ page_id: page.id, error: metaErrorText(e) }); continue }
      for (const ch of wanted) {
        const ext = ch === 'messenger' ? page.id : page.instagram!.id
        const existingId = have.get(`${ch}:${ext}`)
        if (!existingId && !underLimit(max, used)) { failed.push({ page_id: page.id, error: 'plan_limit' }); continue }
        let id: string
        try { id = existingId || await accountIdFor(db, ownerId, ch, ext) } catch (e) { failed.push({ page_id: page.id, error: e instanceof ChannelError ? e.code : 'save_failed' }); continue }
        const row = {
          id, user_id: ownerId, channel: ch, provider: 'meta', external_id: ext,
          name: ch === 'messenger' ? page.name : (page.instagram!.username ? `@${page.instagram!.username}` : page.name),
          config: { page_id: page.id, page_name: page.name, picture: ch === 'messenger' ? page.picture : page.instagram!.picture, username: ch === 'instagram' ? page.instagram!.username : null },
          secrets: sealSecrets(id, { page_token: page.access_token }),
          status: 'active', last_error: null, updated_at: new Date().toISOString(),
        }
        if (existingId) {
          // The name may have been changed here; a paused account stays paused.
          const { name: _n, status: _s, ...fresh } = row
          const { data, error } = await db.from('channel_accounts').update({ ...fresh, ...(paused.has(existingId) ? {} : { status: 'active' }) }).eq('id', existingId).eq('user_id', ownerId).select('*').single()
          if (error) { failed.push({ page_id: page.id, error: 'save_failed' }); continue }
          created.push(data as ChannelAccount)
        } else {
          const { data, error } = await db.from('channel_accounts').insert({ ...row, webhook_token: newWebhookToken(), created_by: ctx.actorId }).select('*').single()
          if (error) { failed.push({ page_id: page.id, error: 'save_failed' }); continue }
          used++
          await restoreConversations(db, id)
          created.push(data as ChannelAccount)
        }
      }
    }
    if (created.length) await dropPendingPages(String(key))
    return res.status(200).json({ accounts: created.map(publicAccount), failed })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
