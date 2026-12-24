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

/**
 * The id for an account about to be connected: the one it had before it was removed (migration 554),
 * so that its customers and conversations are found again, else a new one.
 * One Page or bot answers in one WABEK account only: its messages would reach one of them.
 */
export async function accountIdFor(db: DB, ownerId: string, channel: ExtraChannel, externalId: string): Promise<string> {
  if (channel !== 'sms' && channel !== 'email') {
    const { data, error } = await db.from('channel_accounts').select('id').eq('channel', channel).eq('external_id', externalId).neq('user_id', ownerId).limit(1)
    if (error) throw error
    if (data?.length) throw new ChannelError('connected_elsewhere', 409)
  }
  const { data } = await db.from('channel_account_history').select('account_id').eq('user_id', ownerId).eq('channel', channel).eq('external_id', externalId).maybeSingle()
  return (data?.account_id as string | undefined) || crypto.randomUUID()
}

/** After an account is connected again: its conversations can be answered again. */
export async function restoreConversations(db: DB, accountId: string): Promise<void> {
  const { error } = await db.rpc('channel_account_restore', { p_account: accountId })
  if (error && !isMissingDbObject(error)) console.error('[channels] conversations not restored:', error.message)
}

const status401 = (e: unknown) => [401, 403].includes((e as { response?: { status?: number } })?.response?.status || 0)

/** Bot of this token; throws a ChannelError Telegram's answer explains. */
async function botOf(token: string) {
  if (!TELEGRAM_TOKEN_RE.test(token)) throw new ChannelError('invalid_bot_token')
  try { return await tgGetMe(token) } catch (e) { throw new ChannelError('bot_token_rejected', 400, tgErrorText(e)) }
}
async function checkTwilio(sid: string, auth: string) {
  if (!TWILIO_SID_RE.test(sid)) throw new ChannelError('invalid_account_sid')
  if (!auth) throw new ChannelError('invalid_auth_token')
  try { await twilioCheck({ account_sid: sid, auth_token: auth }) } catch (e) { throw new ChannelError('credentials_rejected', 400, smsErrorText(e)) }
}
/** The Infobip host of what was typed, checked with the key. */
async function checkInfobip(baseUrl: string, key: string, from: string): Promise<string> {
  const host = infobipHost(baseUrl)
  if (!host || !INFOBIP_HOST_RE.test(host)) throw new ChannelError('invalid_base_url')
  if (!key) throw new ChannelError('invalid_api_key')
  try { await infobipCheck({ base_url: host, api_key: key, from }) } catch (e) {
    if (status401(e)) throw new ChannelError('credentials_rejected', 400, smsErrorText(e))
  }
  return host
}

/** Creates a Telegram / SMS / email account from the dashboard form. */
export async function createAccount(ownerId: string, actorId: string, body: Record<string, unknown>): Promise<ChannelAccount> {
  const db = supabaseAdmin()
  const channel = body.channel as ExtraChannel
  const webhook_token = newWebhookToken()
  const name = s(body.name, 80)
  const insert = async (row: Partial<ChannelAccount> & { id: string }) => {
    const { error } = await db.from('channel_accounts').insert({ ...row, channel, webhook_token, user_id: ownerId, created_by: actorId })
    if (error) throw (error.code === '23505' ? new ChannelError('already_connected', 409) : error)
  }
  let id: string

  if (channel === 'telegram') {
    const token = s(body.bot_token, 120)
    const bot = await botOf(token)
    id = await accountIdFor(db, ownerId, channel, bot.id)
    const secret = newWebhookToken()
    await insert({
      id, provider: 'telegram', external_id: bot.id, name: name || bot.name || (bot.username ? `@${bot.username}` : 'Telegram'),
      config: { username: bot.username }, secrets: sealSecrets(id, { bot_token: token, webhook_secret: secret }),
    })
    try {
      await tgSetWebhook(token, webhookUrlFor({ channel, webhook_token, provider: 'telegram' })!, secret)
    } catch (e) {
      await db.from('channel_accounts').delete().eq('id', id)
      throw new ChannelError('webhook_failed', 502, tgErrorText(e))
    }
  } else if (channel === 'sms' && body.provider !== 'infobip') {
    const sid = s(body.account_sid, 64), auth = s(body.auth_token, 128), from = s(body.from, 40), msid = s(body.messaging_service_sid, 64)
    if (TWILIO_SID_RE.test(sid) && auth && !from && !TWILIO_MSID_RE.test(msid)) throw new ChannelError('invalid_from')
    await checkTwilio(sid, auth)
    const ext = from.replace(/\D/g, '') || msid
    id = await accountIdFor(db, ownerId, channel, ext)
    await insert({ id, provider: 'twilio', external_id: ext, name: name || from || msid, config: { account_sid: sid, from: from || null, messaging_service_sid: msid || null }, secrets: sealSecrets(id, { auth_token: auth }) })
  } else if (channel === 'sms') {
    const key = s(body.api_key, 200), from = s(body.from, 20)
    if (infobipHost(s(body.base_url, 120)) && key && !from) throw new ChannelError('invalid_from')
    const host = await checkInfobip(s(body.base_url, 120), key, from)
    const ext = /^\+?\d+$/.test(from) ? from.replace(/\D/g, '') : from
    id = await accountIdFor(db, ownerId, channel, ext)
    await insert({ id, provider: 'infobip', external_id: ext, name: name || from, config: { base_url: host, from }, secrets: sealSecrets(id, { api_key: key }) })
  } else if (channel === 'email') {
    const address = s(body.address, 254).toLowerCase()
    const sending = { ...(body.sending as EmailProviderConfig || {}), from_email: address, from_name: s(body.from_name, 120) || name || null } as EmailProviderConfig
    const bad = validateProviderConfig(sending)
    if (bad) throw new ChannelError(`invalid_${bad}`)
    const inbound = (EMAIL_INBOUND_PROVIDERS as readonly string[]).includes(String(body.inbound_provider)) ? String(body.inbound_provider) : 'mailgun'
    id = await accountIdFor(db, ownerId, channel, address)
    await insert({
      id, provider: 'email', external_id: address, name: name || address,
      config: { inbound_provider: inbound, sending: sealConfig(sending, `channel_accounts:${id}`) },
      secrets: sealSecrets(id, { inbound_signing_key: s(body.inbound_signing_key, 200) || null }),
    })
  } else {
    throw new ChannelError('invalid_channel')
  }
  await restoreConversations(db, id)
  const { data } = await db.from('channel_accounts').select('*').eq('id', id).single()
  return data as ChannelAccount
}

/**
 * Rename / pause / new credentials. A secret left empty stays as it is; the bot, number or mailbox itself
 * cannot change (that is another account). New credentials that work end the "Needs attention" state.
 */
export async function updateAccount(acc: ChannelAccount, body: Record<string, unknown>): Promise<ChannelAccount> {
  const db = supabaseAdmin()
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 80)
  if (body.status === 'active' || body.status === 'disabled') { patch.status = body.status; if (body.status === 'active') patch.last_error = null }
  const working = () => { if (acc.status === 'error' && !patch.status) { patch.status = 'active'; patch.last_error = null } }

  if (acc.channel === 'telegram' && s(body.bot_token)) {
    const token = s(body.bot_token, 120)
    const bot = await botOf(token)
    if (bot.id !== acc.external_id) throw new ChannelError('other_bot')
    const secret = newWebhookToken()
    try { await tgSetWebhook(token, webhookUrlFor(acc)!, secret) } catch (e) { throw new ChannelError('webhook_failed', 502, tgErrorText(e)) }
    patch.secrets = sealSecrets(acc.id, { bot_token: token, webhook_secret: secret }, acc.secrets)
    patch.config = { ...acc.config, username: bot.username }
    working()
  }
  if (acc.provider === 'twilio' && (s(body.auth_token) || s(body.account_sid) || body.messaging_service_sid !== undefined)) {
    const sid = s(body.account_sid, 64) || String(acc.config.account_sid || ''), typed = s(body.auth_token, 128)
    const msid = body.messaging_service_sid === undefined ? String(acc.config.messaging_service_sid || '') : s(body.messaging_service_sid, 64)
    if ((msid && !TWILIO_MSID_RE.test(msid)) || (!msid && !acc.config.from)) throw new ChannelError('invalid_from')
    await checkTwilio(sid, typed || secretOf(acc, 'auth_token') || '')
    patch.config = { ...acc.config, account_sid: sid, messaging_service_sid: msid || null }
    if (typed) patch.secrets = sealSecrets(acc.id, { auth_token: typed }, acc.secrets)
    working()
  }
  if (acc.provider === 'infobip' && (s(body.api_key) || s(body.base_url))) {
    const typed = s(body.api_key, 200)
    const host = await checkInfobip(s(body.base_url, 120) || String(acc.config.base_url || ''), typed || secretOf(acc, 'api_key') || '', String(acc.config.from || ''))
    patch.config = { ...acc.config, base_url: host }
    if (typed) patch.secrets = sealSecrets(acc.id, { api_key: typed }, acc.secrets)
    working()
  }
  if (acc.channel === 'email') {
    const config = { ...acc.config }
    const prev = acc.config.sending as EmailProviderConfig | undefined
    const fromName = typeof body.from_name === 'string' ? s(body.from_name, 120) || null : prev?.from_name || null
    if ((EMAIL_INBOUND_PROVIDERS as readonly string[]).includes(String(body.inbound_provider))) config.inbound_provider = body.inbound_provider
    if (body.sending && typeof body.sending === 'object') {
      const next = { ...(body.sending as EmailProviderConfig), from_email: acc.external_id, from_name: fromName } as EmailProviderConfig
      const sealed = sealConfig(next, `channel_accounts:${acc.id}`, prev)
      const bad = validateProviderConfig(openConfig(sealed, `channel_accounts:${acc.id}`))
      if (bad) throw new ChannelError(`invalid_${bad}`)
      config.sending = sealed
      working()
    } else if (prev) config.sending = { ...prev, from_name: fromName }
    patch.config = config
    if (typeof body.inbound_signing_key === 'string' && body.inbound_signing_key.trim()) patch.secrets = sealSecrets(acc.id, { inbound_signing_key: body.inbound_signing_key.trim() }, acc.secrets)
    // Asked for by name: an empty field alone means "keep it".
    else if (body.remove_signing_key === true) patch.secrets = Object.fromEntries(Object.entries(acc.secrets).filter(([k]) => k !== 'inbound_signing_key'))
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
    // The bot or Page may still be used: by the other Meta channel of the same Page, or in another WABEK account.
    const pageId = String(acc.config.page_id || acc.external_id)
    const others = db.from('channel_accounts').select('id').eq('provider', acc.provider).neq('id', acc.id)
    const { data: used, error } = acc.provider === 'meta' ? await others.contains('config', { page_id: pageId }).limit(1)
      : acc.channel === 'telegram' ? await others.eq('external_id', acc.external_id).limit(1) : { data: [], error: null }
    const token = secretOf(acc, acc.provider === 'meta' ? 'page_token' : 'bot_token')
    if (!used?.length && !error && token) {
      if (acc.channel === 'telegram') await tgDeleteWebhook(token)
      if (acc.provider === 'meta') await unsubscribeMetaPage(pageId, token).catch(() => {})
    }
  } catch { /* the account is removed anyway */ }
  const { error } = await db.from('channel_accounts').delete().eq('id', acc.id).eq('user_id', acc.user_id)
  if (error) throw error
}

export const isNotMigrated = (e: unknown) => isMissingDbObject(e as { code?: string; message?: string })
