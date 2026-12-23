import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { ChannelError, deleteAccount, publicAccount, testAccount, updateAccount } from '@/lib/channels/accounts'
import { isEmail } from '@/lib/channels/email-transport'
import type { ChannelAccount } from '@/lib/channels/server'

// One connected account.
//   PUT    { name?, status?: 'active'|'disabled',
//            bot_token? | account_sid?, auth_token?, messaging_service_sid? | base_url?, api_key? |
//            inbound_provider?, inbound_signing_key?, remove_signing_key?, from_name?, sending? }   (an empty secret = unchanged)
//   POST   { action: 'test', to? }  → { ok, detail? }  (email: sends a test message to `to`)
//   DELETE → removes the account (Telegram webhook / Meta page subscription are released).
//          Its conversations stay in the inbox, and can be answered again when the same account is connected again.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_omnichannel', write: req.method !== 'GET' })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const { data, error } = await ctx.db.from('channel_accounts').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
  if (error) return chDbError(res, error, 'account load')
  const acc = data as ChannelAccount | null
  if (!acc) return res.status(404).json({ error: 'Not found' })

  try {
    if (req.method === 'GET') return res.status(200).json({ account: publicAccount(acc) })
    if (req.method === 'PUT') return res.status(200).json({ account: publicAccount(await updateAccount(acc, (req.body || {}) as Record<string, unknown>)) })
    if (req.method === 'POST' && req.body?.action === 'test') {
      const to = typeof req.body.to === 'string' ? req.body.to.trim() : undefined
      if (acc.channel === 'email' && !isEmail(to)) return res.status(400).json({ error: 'to_required', code: 'to_required' })
      const r = await testAccount(acc, to)
      // A paused account stays paused, whatever the test says.
      if (acc.status !== 'disabled') await ctx.db.from('channel_accounts').update(r.ok ? { status: 'active', last_error: null } : { status: 'error', last_error: r.detail || 'test failed' }).eq('id', acc.id).neq('status', 'disabled')
      return res.status(200).json(r)
    }
    if (req.method === 'DELETE') { await deleteAccount(acc); return res.status(200).json({ ok: true }) }
  } catch (e) {
    if (e instanceof ChannelError) return res.status(e.status).json({ error: e.code, code: e.code, detail: e.detail || null })
    return chDbError(res, e, 'account update')
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
