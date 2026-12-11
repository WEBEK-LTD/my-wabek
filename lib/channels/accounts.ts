// Creating, testing and removing connected channel accounts (dashboard and API).
// Server-side only. Telegram webhooks are registered automatically; SMS and
// email accounts get a webhook URL to paste at the provider.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { redactConfig, sealConfig, validateProviderConfig, openConfig, sendEmail, type EmailProviderConfig } from './email-transport'
import { EMAIL_INBOUND_PROVIDERS, type ExtraChannel } from './types'
import { TELEGRAM_TOKEN_RE } from './core'
import { tgDeleteWebhook, tgErrorText, tgGetMe, tgSetWebhook } from './providers/telegram'
import { INFOBIP_HOST_RE, TWILIO_MSID_RE, TWILIO_SID_RE, infobipCheck, infobipHost, smsErrorText, twilioCheck } from './providers/sms'
import { metaErrorText, unsubscribeMetaPage } from './providers/meta'
import { newWebhookToken, sealSecrets, secretOf, webhookUrlFor, type ChannelAccount, type DB } from './server'

export class ChannelError extends Error {
  constructor(public code: string, public status = 400, public detail?: string) { super(code) }
}

/** Dashboard view of an account: no secrets, the webhook URL to paste when there is one. */
export function publicAccount(a: ChannelAccount) {
  const config = { ...(a.config || {}) } as Record<string, unknown>
  if (config.sending && typeof config.sending === 'object') config.sending = redactConfig(config.sending as EmailProviderConfig)
  return {
    id: a.id, channel: a.channel, provider: a.provider, name: a.name, external_id: a.external_id, status: a.status,
    last_error: a.last_error, last_inbound_at: a.last_inbound_at, created_at: a.created_at, config,
    webhook_url: a.channel === 'sms' || a.channel === 'email' ? webhookUrlFor(a) : null,
    has_secrets: Object.keys(a.secrets || {}),
  }
}

export async function countAccounts(db: DB, ownerId: string): Promise<number> {
  const { count, error } = await db.from('channel_accounts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (error) throw error
  return count || 0
}

const s = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Creates a Telegram / SMS / email account from the dashboard form. */
export async function createAccount(ownerId: string, actorId: string, body: Record<string, unknown>): Promise<ChannelAccount> {
  const db = supabaseAdmin()
  const channel = body.channel as ExtraChannel
  const id = crypto.randomUUID()
  const webhook_token = newWebhookToken()
  let row: Partial<ChannelAccount> & { id: string }

  if (channel === 'telegram') {
    const token = s(body.bot_token, 120)
    if (!TELEGRAM_TOKEN_RE.test(token)) throw new ChannelError('invalid_bot_token')
    let bot
    try { bot = await tgGetMe(token) } catch (e) { throw new ChannelError('bot_token_rejected', 400, tgErrorText(e)) }
    const secret = newWebhookToken()
    row = {
      id, channel, provider: 'telegram', external_id: bot.id, name: s(body.name, 80) || bot.name || (bot.username ? `@${bot.username}` : 'Telegram'),
      config: { username: bot.username }, secrets: sealSecrets(id, { bot_token: token, webhook_secret: secret }), webhook_token,
    }
    const { error } = await db.from('channel_accounts').insert({ ...row, user_id: ownerId, created_by: actorId })
    if (error) throw (error.code === '23505' ? new ChannelError('already_connected', 409) : error)
    try {
      await tgSetWebhook(token, webhookUrlFor({ channel, webhook_token, provider: 'telegram' })!, secret)
    } catch (e) {
      await db.from('channel_accounts').delete().eq('id', id)
      throw new ChannelError('webhook_failed', 502, tgErrorText(e))
    }
  } else if (channel === 'sms') {
    const provider = body.provider === 'infobip' ? 'infobip' : 'twilio'
    if (provider === 'twilio') {
      const sid = s(body.account_sid, 64), auth = s(body.auth_token, 128), from = s(body.from, 40), msid = s(body.messaging_service_sid, 64)
      if (!TWILIO_SID_RE.test(sid)) throw new ChannelError('invalid_account_sid')
      if (!auth) throw new ChannelError('invalid_auth_token')
      if (!from && !TWILIO_MSID_RE.test(msid)) throw new ChannelError('invalid_from')
      try { await twilioCheck({ account_sid: sid, auth_token: auth }) } catch (e) { throw new ChannelError('credentials_rejected', 400, smsErrorText(e)) }
      const ext = from.replace(/\D/g, '') || msid
      row = { id, channel, provider, external_id: ext, name: s(body.name, 80) || (from || msid), config: { account_sid: sid, from: from || null, messaging_service_sid: msid || null }, secrets: sealSecrets(id, { auth_token: auth }), webhook_token }
    } else {
      const host = infobipHost(s(body.base_url, 120)), key = s(body.api_key, 200), from = s(body.from, 20)
      if (!host || !INFOBIP_HOST_RE.test(host)) throw new ChannelError('invalid_base_url')
      if (!key) throw new ChannelError('invalid_api_key')
      if (!from) throw new ChannelError('invalid_from')
      try { await infobipCheck({ base_url: host, api_key: key, from }) } catch (e) {
        const st = (e as { response?: { status?: number } })?.response?.status
        if (st === 401 || st === 403) throw new ChannelError('credentials_rejected', 400, smsErrorText(e))
      }
      row = { id, channel, provider, external_id: /^\+?\d+$/.test(from) ? from.replace(/\D/g, '') : from, name: s(body.name, 80) || from, config: { base_url: host, from }, secrets: sealSecrets(id, { api_key: key }), webhook_token }
    }
    const { error } = await db.from('channel_accounts').insert({ ...row, user_id: ownerId, created_by: actorId })
    if (error) throw (error.code === '23505' ? new ChannelError('already_connected', 409) : error)
  } else if (channel === 'email') {
    const address = s(body.address, 254).toLowerCase()
    const sending = { ...(body.sending as EmailProviderConfig || {}), from_email: address, from_name: s(body.from_name, 120) || s(body.name, 80) || null } as EmailProviderConfig
    const bad = validateProviderConfig(sending)
    if (bad) throw new ChannelError(`invalid_${bad}`)
    const inbound = (EMAIL_INBOUND_PROVIDERS as readonly string[]).includes(String(body.inbound_provider)) ? String(body.inbound_provider) : 'mailgun'
    row = {
      id, channel, provider: 'email', external_id: address, name: s(body.name, 80) || address,
      config: { inbound_provider: inbound, sending: sealConfig(sending, `channel_accounts:${id}`) },
      secrets: sealSecrets(id, { inbound_signing_key: s(body.inbound_signing_key, 200) || null }), webhook_token,
    }
    const { error } = await db.from('channel_accounts').insert({ ...row, user_id: ownerId, created_by: actorId })
    if (error) throw (error.code === '23505' ? new ChannelError('already_connected', 409) : error)
  } else {
    throw new ChannelError('invalid_channel')
  }
  const { data } = await db.from('channel_accounts').select('*').eq('id', id).single()
  return data as ChannelAccount
}

/** Rename / pause / update the email or SMS settings of an account. */
export async function updateAccount(acc: ChannelAccount, body: Record<string, unknown>): Promise<ChannelAccount> {
  const db = supabaseAdmin()
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 80)
  if (body.status === 'active' || body.status === 'disabled') { patch.status = body.status; if (body.status === 'active') patch.last_error = null }
  if (acc.channel === 'email') {
    const config = { ...acc.config }
    if ((EMAIL_INBOUND_PROVIDERS as readonly string[]).includes(String(body.inbound_provider))) config.inbound_provider = body.inbound_provider
    if (body.sending && typeof body.sending === 'object') {
      const prev = acc.config.sending as EmailProviderConfig | undefined
      const next = { ...(body.sending as EmailProviderConfig), from_email: acc.external_id, from_name: s(body.from_name, 120) || prev?.from_name || null } as EmailProviderConfig
      const sealed = sealConfig(next, `channel_accounts:${acc.id}`, prev)
      const bad = validateProviderConfig(openConfig(sealed, `channel_accounts:${acc.id}`))
      if (bad) throw new ChannelError(`invalid_${bad}`)
      config.sending = sealed
    }
    patch.config = config
    if (typeof body.inbound_signing_key === 'string') patch.secrets = sealSecrets(acc.id, { inbound_signing_key: body.inbound_signing_key.trim() || null }, body.inbound_signing_key.trim() ? acc.secrets : Object.fromEntries(Object.entries(acc.secrets).filter(([k]) => k !== 'inbound_signing_key')))
  }
  const { data, error } = await db.from('channel_accounts').update(patch).eq('id', acc.id).eq('user_id', acc.user_id).select('*').single()
  if (error) throw error
  return data as ChannelAccount
}

/** Checks the connection; email: sends a test message to `to`. */
export async function testAccount(acc: ChannelAccount, to?: string): Promise<{ ok: boolean; detail?: string }> {
  try {
    if (acc.channel === 'telegram') { await tgGetMe(secretOf(acc, 'bot_token') || ''); return { ok: true } }
    if (acc.channel === 'sms') {
      if (acc.provider === 'twilio') await twilioCheck({ account_sid: String(acc.config.account_sid || ''), auth_token: secretOf(acc, 'auth_token') || '' })
      else await infobipCheck({ base_url: String(acc.config.base_url || ''), api_key: secretOf(acc, 'api_key') || '', from: String(acc.config.from || '') })
      return { ok: true }
    }
    if (acc.channel === 'email') {
      if (!to) return { ok: false, detail: 'to_required' }
      const cfg = openConfig(acc.config.sending as EmailProviderConfig, `channel_accounts:${acc.id}`)
      const r = await sendEmail(cfg, { to, subject: 'WABEK — test', text: 'This test message was sent from your mailbox connected to the WABEK inbox.' })
      return r.ok ? { ok: true } : { ok: false, detail: r.error }
    }
    // Meta: the page token still works.
    const axios = (await import('axios')).default
    const { WA_API_VERSION } = await import('@/lib/whatsapp')
    await axios.get(`https://graph.facebook.com/${WA_API_VERSION}/${encodeURIComponent(String(acc.config.page_id || acc.external_id))}`, { params: { fields: 'id,name', access_token: secretOf(acc, 'page_token') || '' }, timeout: 10000 })
    return { ok: true }
  } catch (e) {
    const detail = acc.provider === 'meta' ? metaErrorText(e) : acc.provider === 'telegram' ? tgErrorText(e) : smsErrorText(e)
    return { ok: false, detail }
  }
}

/** Disconnects the provider side (Telegram webhook, Meta page subscription) then deletes the row. */
export async function deleteAccount(acc: ChannelAccount): Promise<void> {
  const db = supabaseAdmin()
  try {
    if (acc.channel === 'telegram') { const t = secretOf(acc, 'bot_token'); if (t) await tgDeleteWebhook(t) }
    if (acc.provider === 'meta') {
      const pageId = String(acc.config.page_id || acc.external_id)
      // The Page subscription also serves the other Meta channel of the same Page.
      const { data: siblings } = await db.from('channel_accounts').select('id').eq('user_id', acc.user_id).eq('provider', 'meta').neq('id', acc.id).contains('config', { page_id: pageId })
      const token = secretOf(acc, 'page_token')
      if (!siblings?.length && token) await unsubscribeMetaPage(pageId, token).catch(() => {})
    }
  } catch { /* the account is removed anyway */ }
  const { error } = await db.from('channel_accounts').delete().eq('id', acc.id).eq('user_id', acc.user_id)
  if (error) throw error
}

export const isNotMigrated = (e: unknown) => isMissingDbObject(e as { code?: string; message?: string })
