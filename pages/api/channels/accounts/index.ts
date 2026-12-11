import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError, underLimit } from '@/lib/channels/plan'
import { ChannelError, countAccounts, createAccount, publicAccount } from '@/lib/channels/accounts'
import { metaAppConfig, metaRedirectUri } from '@/lib/channels/providers/meta'
import { appBaseUrl } from '@/lib/email'
import type { ChannelAccount } from '@/lib/channels/server'

// Connected channel accounts (Channels page).
//   GET  → { accounts, usage: { used, max }, platform: { meta, meta_webhook_url, meta_redirect_uri } }
//   POST { channel: 'telegram', bot_token, name? }
//        { channel: 'sms', provider: 'twilio', account_sid, auth_token, from | messaging_service_sid, name? }
//        { channel: 'sms', provider: 'infobip', base_url, api_key, from, name? }
//        { channel: 'email', address, name?, from_name?, inbound_provider, inbound_signing_key?, sending: { provider, smtp|sendgrid|mailgun|ses } }
//        → 201 { account }   (Instagram / Messenger: /api/channels/meta/connect)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_omnichannel' })
  if (!ctx) return
  const { db, ownerId } = ctx
  const max = ctx.plan.limits.max_channel_accounts

  if (req.method === 'GET') {
    const { data, error } = await db.from('channel_accounts').select('*').eq('user_id', ownerId).order('created_at', { ascending: true })
    if (error) return chDbError(res, error, 'accounts list')
    const accounts = (data || []) as ChannelAccount[]
    return res.status(200).json({
      accounts: accounts.map(publicAccount),
      usage: { used: accounts.length, max },
      platform: {
        meta: !!(await metaAppConfig()),
        meta_webhook_url: `${appBaseUrl()}/api/channels/webhooks/meta`,
        meta_redirect_uri: metaRedirectUri(),
      },
    })
  }

  if (req.method === 'POST') {
    try {
      if (!underLimit(max, await countAccounts(db, ownerId))) {
        return res.status(403).json({ error: 'Channel account limit reached for your plan', code: 'plan_limit', limit: max, upgrade_required: true })
      }
      const acc = await createAccount(ownerId, ctx.actorId, (req.body || {}) as Record<string, unknown>)
      return res.status(201).json({ account: publicAccount(acc) })
    } catch (e) {
      if (e instanceof ChannelError) return res.status(e.status).json({ error: e.code, code: e.code, detail: e.detail || null })
      return chDbError(res, e, 'account create')
    }
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
