// Unified inbox channels — server side: connected accounts, contact identities,
// inbound processing and replies. Every query is scoped to the account owner.
//
// Inbound (any channel) → find / create the contact through its channel
// identity (SMS → phone, email → address, Telegram shared contact → phone;
// otherwise a contact with a placeholder phone, see ./types) → host media →
// messages row (channel, channel_account_id, instance_id NULL) → conversation
// (one per contact per channel account) → notification + outgoing webhook.
// No WhatsApp bot / flow runs on these channels. SMS: a STOP / START keyword
// also updates the contact's subscription and is confirmed once (./sms-compliance).
import { randomBytes } from 'crypto'
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { insertMessage } from '@/lib/message-insert'
import { notifyNewMessage } from '@/lib/notifications'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { recordContactSource } from '@/lib/crm/source'
import { mergePlan, type MergeableContact } from '@/lib/crm/core'
import { markConversationRead } from '@/lib/inbox-unread'
import { uploadMediaBuffer } from '@/lib/media-storage'
import { safeFetch } from '@/lib/security'
import { appBaseUrl } from '@/lib/email'
import { isMissingDbObject } from '@/lib/db-compat'
import { sendEmail, openConfig, type EmailProviderConfig } from './email-transport'
import { CHANNEL_LIMITS, placeholderPhone, isPlaceholderPhone, type ExtraChannel } from './types'
import { metaWindow, previewOf, replySubject, storedMessageId, storedType, type InboundMessage } from './core'
import { metaErrorText, metaProfile, metaSend } from './providers/meta'
import { tgDownload, tgErrorText, tgSend } from './providers/telegram'
import { infobipSend, smsErrorText, twilioSend, type InfobipCreds, type TwilioCreds } from './providers/sms'
import { keywordLang, matchSmsOptKeyword, pickSmsLang, shouldSendSmsOptConfirmation, smsOptConfirmation, withSmsOptOutLine } from './sms-compliance'

export type DB = ReturnType<typeof supabaseAdmin>

export interface ChannelAccount {
  id: string
  user_id: string
  channel: ExtraChannel
  provider: 'meta' | 'telegram' | 'twilio' | 'infobip' | 'email'
  name: string
  external_id: string
  config: Record<string, unknown>
  secrets: Record<string, string>
  webhook_token: string
  status: 'active' | 'error' | 'disabled'
  last_error: string | null
  last_inbound_at: string | null
  created_at: string
}

/** Columns safe for the dashboard (no secrets). */
export const PUBLIC_ACCOUNT_FIELDS = 'id, channel, provider, name, external_id, config, status, last_error, last_inbound_at, created_at, webhook_token'

// ── Secrets ──────────────────────────────────────────────────────────────────

const aad = (accountId: string, key: string) => `channel_accounts:${accountId}:${key}`
export function sealSecrets(accountId: string, values: Record<string, string | undefined | null>, previous: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = { ...previous }
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === 'string' && v) out[k] = encryptSecret(v, aad(accountId, k))
  }
  return out
}
export const secretOf = (acc: Pick<ChannelAccount, 'id' | 'secrets'>, key: string): string | null => decryptSecret(acc.secrets?.[key], aad(acc.id, key))
export const newWebhookToken = () => randomBytes(24).toString('hex')

/** Inbound webhook URL the account pastes at its provider (Telegram is set automatically). */
export function webhookUrlFor(acc: Pick<ChannelAccount, 'channel' | 'webhook_token' | 'provider'>): string | null {
  const base = appBaseUrl()
  if (acc.channel === 'telegram') return `${base}/api/channels/webhooks/telegram/${acc.webhook_token}`
  if (acc.channel === 'sms') return `${base}/api/channels/webhooks/sms/${acc.webhook_token}`
  if (acc.channel === 'email') return `${base}/api/channels/webhooks/email/${acc.webhook_token}`
  return null
}

// ── Accounts ─────────────────────────────────────────────────────────────────

export async function accountByToken(db: DB, token: string): Promise<ChannelAccount | null> {
  if (!/^[a-f0-9]{48}$/.test(token)) return null
  const { data } = await db.from('channel_accounts').select('*').eq('webhook_token', token).maybeSingle()
  return (data as ChannelAccount | null) || null
}

/**
 * Accounts receiving a Meta webhook for this Page / Instagram id. Like the
 * WhatsApp webhook, an id connected by two different WABEK accounts is ignored.
 */
export async function metaAccounts(db: DB, channel: 'messenger' | 'instagram', externalId: string): Promise<ChannelAccount | null> {
  const { data } = await db.from('channel_accounts').select('*').eq('channel', channel).eq('external_id', externalId).neq('status', 'disabled').limit(5)
  const rows = (data || []) as ChannelAccount[]
  if (!rows.length) return null
  if (new Set(rows.map(r => r.user_id)).size > 1) {
    console.error(`[channels] ${channel} ${externalId} is connected by ${rows.length} accounts — ignoring`)
    return null
  }
  return rows[0]
}

export async function markAccount(db: DB, id: string, patch: { status?: ChannelAccount['status']; last_error?: string | null; last_inbound_at?: string }) {
  await db.from('channel_accounts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
}

// ── Contacts through channel identities ──────────────────────────────────────

interface ContactRow { id: string; phone: string; name: string | null; email: string | null; is_blocked: boolean | null; opted_out: boolean | null }

async function insertContact(db: DB, acc: ChannelAccount, fields: { phone: string; name?: string | null; email?: string | null }): Promise<ContactRow | null> {
  const { data, error } = await db.from('contacts').insert({
    user_id: acc.user_id, phone: fields.phone, name: fields.name || null, email: fields.email || null, tags: [],
  }).select('id, phone, name, email, is_blocked, opted_out').maybeSingle()
  if (error) {
    // Same phone created concurrently → use it.
    const { data: again } = await db.from('contacts').select('id, phone, name, email, is_blocked, opted_out').eq('user_id', acc.user_id).eq('phone', fields.phone).maybeSingle()
    return (again as ContactRow | null) || null
  }
  if (data) {
    await recordContactSource(db, acc.user_id, [data.id], 'other', { channel: acc.channel, channel_account_id: acc.id })
    void emitWebhookEvent(acc.user_id, 'contact_created', { contact_id: data.id, phone: isPlaceholderPhone(data.phone) ? null : data.phone, email: data.email, name: data.name, source: `inbound_${acc.channel}` })
  }
  return (data as ContactRow | null) || null
}

/** Folds a placeholder contact into the contact that owns the real phone (Telegram shared contact). */
async function mergeInto(db: DB, ownerId: string, primaryId: string, otherId: string): Promise<boolean> {
  const { data: rows } = await db.from('contacts').select('*').eq('user_id', ownerId).in('id', [primaryId, otherId])
  const primary = rows?.find(r => r.id === primaryId) as MergeableContact | undefined
  const other = rows?.find(r => r.id === otherId) as MergeableContact | undefined
  if (!primary || !other) return false
  const { error } = await db.rpc('crm_merge_contacts', { p_owner: ownerId, p_primary: primaryId, p_other: otherId, p_by: null, p_patch: mergePlan(primary, other) })
  if (error) { console.error('[channels] identity merge failed:', error.message); return false }
  return true
}

/**
 * The contact behind a sender on this channel account (created on first
 * contact). Returns null for a blocked contact (message dropped).
 */
export async function resolveContact(db: DB, acc: ChannelAccount, msg: InboundMessage): Promise<{ contact: ContactRow; isNew: boolean } | { blocked: true } | null> {
  const sel = 'id, phone, name, email, is_blocked, opted_out'
  const { data: ident } = await db.from('channel_identities').select('id, contact_id, display_name, username')
    .eq('channel_account_id', acc.id).eq('external_id', msg.senderId).maybeSingle()
  let contact: ContactRow | null = null
  let isNew = false

  if (ident?.contact_id) {
    const { data } = await db.from('contacts').select(sel).eq('id', ident.contact_id).eq('user_id', acc.user_id).maybeSingle()
    contact = (data as ContactRow | null) || null
  }

  if (!contact) {
    if (acc.channel === 'sms') {
      const { data } = await db.from('contacts').select(sel).eq('user_id', acc.user_id).eq('phone', msg.senderId).maybeSingle()
      contact = (data as ContactRow | null) || (await insertContact(db, acc, { phone: msg.senderId }))
      isNew = !data
    } else if (acc.channel === 'email') {
      const { data } = await db.from('contacts').select(sel).eq('user_id', acc.user_id).ilike('email', msg.senderId).limit(1)
      contact = (data?.[0] as ContactRow | undefined) || null
      if (!contact) { contact = await insertContact(db, acc, { phone: placeholderPhone('email', acc.id, msg.senderId), name: msg.name || null, email: msg.senderId }); isNew = true }
    } else {
      let name = msg.name || null
      let username = msg.username || null
      if ((acc.channel === 'instagram' || acc.channel === 'messenger') && !name) {
        const token = secretOf(acc, 'page_token')
        if (token) { const p = await metaProfile(acc.channel, msg.senderId, token); name = p.name; username = p.username }
      }
      contact = await insertContact(db, acc, { phone: placeholderPhone(acc.channel, acc.id, msg.senderId), name: name || (username ? `@${username}` : null) })
      isNew = true
      msg.name = name; msg.username = username
    }
    if (!contact) return null
    if (ident?.id) {
      await db.from('channel_identities').update({ contact_id: contact.id, last_seen_at: new Date().toISOString() }).eq('id', ident.id)
    } else {
      await db.from('channel_identities').upsert({
        user_id: acc.user_id, contact_id: contact.id, channel: acc.channel, channel_account_id: acc.id,
        external_id: msg.senderId, display_name: msg.name || null, username: msg.username || null, last_seen_at: new Date().toISOString(),
      }, { onConflict: 'channel_account_id,external_id' })
    }
  } else {
    await db.from('channel_identities').update({
      last_seen_at: new Date().toISOString(),
      ...(msg.name && msg.name !== ident?.display_name ? { display_name: msg.name } : {}),
      ...(msg.username && msg.username !== ident?.username ? { username: msg.username } : {}),
    }).eq('id', ident!.id)
  }

  // Telegram: the person shared their own phone → link to that phone's contact.
  if (msg.sharedPhone && isPlaceholderPhone(contact.phone)) {
    const { data: owner } = await db.from('contacts').select(sel).eq('user_id', acc.user_id).eq('phone', msg.sharedPhone).maybeSingle()
    if (owner && owner.id !== contact.id) {
      if (await mergeInto(db, acc.user_id, owner.id, contact.id)) contact = owner as ContactRow
    } else if (!owner) {
      const { error } = await db.from('contacts').update({ phone: msg.sharedPhone, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', acc.user_id)
      if (!error) contact = { ...contact, phone: msg.sharedPhone }
    }
  }

  if (contact.is_blocked) return { blocked: true }
  return { contact, isNew }
}

// ── Media ────────────────────────────────────────────────────────────────────

const EXT_MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg', pdf: 'application/pdf' }

/** Re-hosts the first attachment on our storage (provider links expire). */
async function hostAttachment(acc: ChannelAccount, msg: InboundMessage): Promise<{ url: string; mime: string; filename: string | null } | null> {
  const a = msg.attachments[0]
  if (!a) return null
  try {
    let buffer: Buffer | null = null
    let mime = a.mime || ''
    if (a.fileId && acc.channel === 'telegram') {
      const token = secretOf(acc, 'bot_token')
      const f = token ? await tgDownload(token, a.fileId) : null
      if (f) { buffer = f.buffer; mime = mime || EXT_MIME[f.path.split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream' }
    } else if (a.url && acc.provider === 'twilio') {
      const sid = String(acc.config.account_sid || ''), tok = secretOf(acc, 'auth_token') || ''
      const r = await axios.get(a.url, { auth: { username: sid, password: tok }, responseType: 'arraybuffer', timeout: 20000, maxContentLength: 16 * 1024 * 1024, maxRedirects: 3 })
      buffer = Buffer.from(r.data); mime = mime || String(r.headers['content-type'] || '')
    } else if (a.url) {
      const r = await safeFetch(a.url, { timeoutMs: 20000, maxBytes: 16 * 1024 * 1024, httpsOnly: true })
      if (r.status >= 200 && r.status < 300) { buffer = r.body; mime = mime || r.headers.get('content-type') || '' }
    }
    if (!buffer?.length) return null
    const up = await uploadMediaBuffer(buffer, { userId: acc.user_id, mimeType: mime || 'application/octet-stream', filename: a.filename })
    return up ? { url: up.url, mime: up.mimeType, filename: a.filename || null } : null
  } catch (e) {
    console.error(`[channels] media hosting failed (${acc.channel}):`, (e as Error)?.message)
    return null
  }
}

// ── Conversations ────────────────────────────────────────────────────────────

export async function upsertChannelConversation(db: DB, acc: ChannelAccount, contactId: string, opts: { reopen: boolean }): Promise<string | null> {
  const now = new Date().toISOString()
  const find = async () => {
    const { data } = await db.from('conversation_assignments').select('id, status')
      .eq('owner_id', acc.user_id).eq('contact_id', contactId).eq('channel_account_id', acc.id).maybeSingle()
    return data as { id: string; status: string } | null
  }
  let existing = await find()
  if (!existing) {
    const { data, error } = await db.from('conversation_assignments').insert({
      owner_id: acc.user_id, contact_id: contactId, instance_id: null, channel: acc.channel, channel_account_id: acc.id,
      status: 'open', priority: 'normal', last_message_at: now, last_activity: now, updated_at: now,
    }).select('id').maybeSingle()
    if (!error && data) return data.id as string
    existing = await find() // created concurrently
    if (!existing) { console.error('[channels] conversation insert failed:', error?.message); return null }
  }
  const patch: Record<string, unknown> = { last_message_at: now, last_activity: now, updated_at: now }
  if (opts.reopen && existing.status !== 'open' && existing.status !== 'spam') patch.status = 'open'
  await db.from('conversation_assignments').update(patch).eq('id', existing.id)
  return existing.id
}

// ── Inbound ──────────────────────────────────────────────────────────────────

export type InboundOutcome = 'stored' | 'duplicate' | 'blocked' | 'failed' | 'ignored'

export async function handleChannelInbound(acc: ChannelAccount, msg: InboundMessage): Promise<InboundOutcome> {
  const db = supabaseAdmin()
  if (acc.status === 'disabled') return 'ignored'
  const storedId = storedMessageId(acc.id, msg.messageId)

  // Cheap duplicate check before any profile lookup / media download (provider retries).
  const { data: seen } = await db.from('messages').select('id').eq('wa_message_id', storedId).limit(1)
  if (seen?.length) return 'duplicate'

  const resolved = await resolveContact(db, acc, msg)
  if (!resolved) return 'failed'
  if ('blocked' in resolved) return 'blocked'
  const { contact } = resolved

  const media = msg.attachments.length ? await hostAttachment(acc, msg) : null
  const content = msg.text || (media ? '' : `[${msg.type}]`)
  const { id, error, duplicate } = await insertMessage({
    user_id: acc.user_id, instance_id: null, contact_id: contact.id,
    wa_message_id: storedId, direction: msg.echo ? 'outbound' : 'inbound',
    type: media ? storedType(msg.type) : 'text', content: content || `[${msg.type}]`,
    status: msg.echo ? 'sent' : 'delivered',
    media_url: media?.url || null, media_mime_type: media?.mime || null, media_filename: media?.filename || null,
    meta: {
      channel_message_id: msg.messageId,
      ...(msg.echo ? { source: 'channel_echo' } : {}),
      ...(msg.subject ? { subject: msg.subject } : {}),
      ...(msg.inReplyTo ? { in_reply_to: msg.inReplyTo } : {}),
      ...(msg.references ? { references: msg.references } : {}),
      ...(acc.channel === 'email' ? { email_message_id: msg.messageId } : {}),
    },
    channel: acc.channel, channel_account_id: acc.id,
  })
  if (duplicate) return 'duplicate'
  if (error) { console.error(`[channels] ${acc.channel} message save failed:`, error); return 'failed' }

  await upsertChannelConversation(db, acc, contact.id, { reopen: !msg.echo })
  // SMS STOP / START: stored like any message above, then the subscription
  // change + one confirmation. Nothing else answers it (no bot / AI / journey
  // runs on channel messages).
  if (!msg.echo && acc.channel === 'sms') await handleSmsOptKeyword(db, acc, contact, msg)
  if (!msg.echo) {
    await markAccount(db, acc.id, { last_inbound_at: new Date().toISOString(), ...(acc.status === 'error' ? { status: 'active', last_error: null } : {}) })
    const who = contact.name || msg.name || msg.username || msg.senderId
    await notifyNewMessage(acc.user_id, who, previewOf(msg), null)
    await emitWebhookEvent(acc.user_id, 'message_received', {
      id, message_id: msg.messageId, channel: acc.channel, channel_account_id: acc.id, from: msg.senderId,
      name: contact.name || msg.name || null, message: content, type: msg.type, media_url: media?.url || null, contact_id: contact.id,
    })
  }
  return 'stored'
}

// ── SMS opt-out keywords ─────────────────────────────────────────────────────

/** Sends one SMS through the account's own provider; returns the provider message id. */
async function smsSend(acc: ChannelAccount, to: string, text: string): Promise<string | null> {
  if (acc.provider === 'twilio') {
    const c: TwilioCreds = { account_sid: String(acc.config.account_sid || ''), auth_token: secretOf(acc, 'auth_token') || '', from: String(acc.config.from || '') || undefined, messaging_service_sid: String(acc.config.messaging_service_sid || '') || undefined }
    return twilioSend(c, to, text)
  }
  const c: InfobipCreds = { base_url: String(acc.config.base_url || ''), api_key: secretOf(acc, 'api_key') || '', from: String(acc.config.from || '') }
  return infobipSend(c, to, text)
}

/** Language for an SMS to this contact: contact field (variables.language / lang) → account default → en. */
async function contactSmsLang(db: DB, ownerId: string, contactId: string, hint?: string | null) {
  try {
    const [{ data: c }, { data: u }] = await Promise.all([
      db.from('contacts').select('variables').eq('id', contactId).eq('user_id', ownerId).maybeSingle(),
      db.from('users').select('language').eq('id', ownerId).maybeSingle(),
    ])
    const vars = ((c as { variables?: Record<string, unknown> | null } | null)?.variables || {}) as Record<string, unknown>
    return pickSmsLang(hint, vars.language, vars.lang, (u as { language?: string } | null)?.language)
  } catch {
    return pickSmsLang(hint)
  }
}

/**
 * Inbound SMS that is exactly an opt-out / opt-in keyword: update the contact
 * (contacts.opted_out), confirm once by SMS on the same account when the state
 * actually changed (not on Twilio +1 numbers, where Advanced Opt-Out replies),
 * then the shared side effects (consent log, outgoing webhook, opt_in
 * automations). Never throws.
 */
export async function handleSmsOptKeyword(db: DB, acc: ChannelAccount, contact: ContactRow, msg: InboundMessage): Promise<'opt_out' | 'opt_in' | null> {
  const kind = matchSmsOptKeyword(msg.text)
  if (!kind) return null
  const optedOut = kind === 'opt_out'
  try {
    const changed = (contact.opted_out === true) !== optedOut
    const phones = Array.from(new Set([msg.senderId, `+${msg.senderId}`, contact.phone].filter(Boolean)))
    const now = new Date().toISOString()
    const { error } = await db.from('contacts').update({ opted_out: optedOut, updated_at: now }).eq('user_id', acc.user_id).eq('id', contact.id)
    if (error) { console.error('[channels/sms] opt-out update failed:', error.message); return kind }
    // Same number saved under another format.
    await db.from('contacts').update({ opted_out: optedOut, updated_at: now }).eq('user_id', acc.user_id).in('phone', phones)
    console.log(`[channels/sms] ${kind} user=${acc.user_id} contact=${contact.id} changed=${changed}`)
    if (!changed) return kind

    if (shouldSendSmsOptConfirmation(acc.provider, msg.accountExternalId)) {
      // The one message sent to a contact who just opted out (bypasses sendOnChannel's opt-out guard).
      const text = smsOptConfirmation(kind, await contactSmsLang(db, acc.user_id, contact.id, keywordLang(msg.text)))
      const meta = { source: 'opt_out_confirmation', keyword: kind }
      try {
        const providerId = await smsSend(acc, msg.senderId, text)
        await insertMessage({
          user_id: acc.user_id, instance_id: null, contact_id: contact.id,
          wa_message_id: providerId ? storedMessageId(acc.id, providerId) : null, direction: 'outbound',
          type: 'text', content: text, status: 'sent',
          meta: { ...meta, ...(providerId ? { channel_message_id: providerId } : {}) }, channel: 'sms', channel_account_id: acc.id,
        })
      } catch (e) {
        const errText = smsErrorText(e)
        console.error('[channels/sms] opt-out confirmation failed:', errText)
        await insertMessage({
          user_id: acc.user_id, instance_id: null, contact_id: contact.id, wa_message_id: null, direction: 'outbound',
          type: 'text', content: text, status: 'failed', meta: { ...meta, error: errText }, channel: 'sms', channel_account_id: acc.id,
        })
      }
    }

    const { onSubscriptionChanged } = await import('@/lib/opt-out')
    await onSubscriptionChanged({
      userId: acc.user_id, phone: isPlaceholderPhone(contact.phone) ? msg.senderId : contact.phone, contactId: contact.id,
      optedOut, source: 'keyword', channel: 'sms', channelAccountId: acc.id,
    })
  } catch (e) {
    console.error('[channels/sms] keyword handling failed:', (e as Error)?.message)
  }
  return kind
}

// ── Outbound (inbox replies, journeys) ───────────────────────────────────────

export interface SendInput {
  ownerId: string
  actorId: string
  conversationId: string
  text?: string
  media?: { url: string; type: 'image' | 'video' | 'audio' | 'document'; mime?: string | null; filename?: string | null }
  /**
   * Marketing / automated send (journeys, campaigns): refused for an opted-out
   * contact on every channel, and an SMS gets the localized "Reply STOP to opt
   * out" line. Leave unset for 1:1 inbox replies and transactional / OTP sends.
   */
  marketing?: boolean
  /** Language of the opt-out line (default: contact's language → account default → en). */
  lang?: string | null
}
export type SendOutcome =
  | { ok: true; id: string; status: 'sent'; mode?: string }
  | { ok: false; code: 'not_found' | 'account_disabled' | 'no_identity' | 'outside_window' | 'too_long' | 'empty' | 'no_attachments' | 'opted_out' | 'provider_error' | 'not_migrated'; error?: string; id?: string }

export async function sendOnChannel(input: SendInput): Promise<SendOutcome> {
  const db = supabaseAdmin()
  const { data: conv, error: convErr } = await db.from('conversation_assignments').select('id, contact_id, channel, channel_account_id')
    .eq('id', input.conversationId).eq('owner_id', input.ownerId).maybeSingle()
  if (convErr) return isMissingDbObject(convErr) ? { ok: false, code: 'not_migrated' } : { ok: false, code: 'not_found' }
  if (!conv?.channel_account_id) return { ok: false, code: 'not_found' }
  const { data: accRow } = await db.from('channel_accounts').select('*').eq('id', conv.channel_account_id).eq('user_id', input.ownerId).maybeSingle()
  const acc = accRow as ChannelAccount | null
  if (!acc) return { ok: false, code: 'not_found' }
  if (acc.status === 'disabled') return { ok: false, code: 'account_disabled' }

  const limits = CHANNEL_LIMITS[acc.channel]
  let text = String(input.text || '').trim()
  if (!text && !input.media) return { ok: false, code: 'empty' }
  if (text.length > limits.maxText) return { ok: false, code: 'too_long', error: String(limits.maxText) }
  if (input.media && !limits.attachments) return { ok: false, code: 'no_attachments' }

  const { data: contact } = await db.from('contacts').select('id, phone, email, name, opted_out').eq('id', conv.contact_id).eq('user_id', input.ownerId).maybeSingle()
  if (!contact) return { ok: false, code: 'not_found' }
  const { data: ident } = await db.from('channel_identities').select('external_id').eq('channel_account_id', acc.id).eq('contact_id', contact.id).order('last_seen_at', { ascending: false, nullsFirst: false }).limit(1)
  let to: string | null = ident?.[0]?.external_id || null
  if (!to && acc.channel === 'sms' && !isPlaceholderPhone(contact.phone)) to = String(contact.phone).replace(/\D/g, '')
  if (!to && acc.channel === 'email' && contact.email) to = String(contact.email).toLowerCase()
  if (!to) return { ok: false, code: 'no_identity' }
  if (acc.channel === 'sms' && contact.opted_out) return { ok: false, code: 'opted_out' }
  if (input.marketing && contact.opted_out) return { ok: false, code: 'opted_out' }
  if (input.marketing && acc.channel === 'sms') {
    text = withSmsOptOutLine(text, await contactSmsLang(db, input.ownerId, contact.id, input.lang))
    if (text.length > limits.maxText) return { ok: false, code: 'too_long', error: String(limits.maxText) }
  }

  // Last inbound message of this thread: Meta window, email threading.
  const { data: lastIn } = await db.from('messages').select('created_at, meta')
    .eq('user_id', input.ownerId).eq('contact_id', contact.id).eq('channel_account_id', acc.id).eq('direction', 'inbound')
    .order('created_at', { ascending: false }).limit(1)
  const last = lastIn?.[0] as { created_at: string; meta: Record<string, unknown> | null } | undefined

  let providerId: string | null = null
  let mode: string | undefined
  let meta: Record<string, unknown> = { source: 'live_chat', sent_by: input.actorId, ...(input.marketing ? { marketing: true } : {}) }
  try {
    switch (acc.channel) {
      case 'instagram':
      case 'messenger': {
        const w = metaWindow(last?.created_at)
        if (w.mode === 'closed') return { ok: false, code: 'outside_window' }
        mode = w.mode
        const token = secretOf(acc, 'page_token')
        const pageId = String(acc.config.page_id || acc.external_id)
        if (!token) return { ok: false, code: 'account_disabled' }
        if (input.media) {
          const t = input.media.type === 'document' ? 'file' : input.media.type
          providerId = await metaSend(pageId, token, to, { attachment: { type: t, url: input.media.url } }, w.mode)
          if (text) providerId = (await metaSend(pageId, token, to, { text }, w.mode)) || providerId
        } else {
          providerId = await metaSend(pageId, token, to, { text }, w.mode)
        }
        meta = { ...meta, messaging_mode: w.mode }
        break
      }
      case 'telegram': {
        const token = secretOf(acc, 'bot_token')
        if (!token) return { ok: false, code: 'account_disabled' }
        providerId = input.media
          ? await tgSend(token, to, { media: { type: input.media.type, url: input.media.url, caption: text || undefined } })
          : await tgSend(token, to, { text })
        break
      }
      case 'sms': {
        providerId = await smsSend(acc, to, text)
        break
      }
      case 'email': {
        // Sending settings: config.sending, its secret fields sealed in place (sealConfig).
        const sending = acc.config.sending as EmailProviderConfig | undefined
        if (!sending) return { ok: false, code: 'account_disabled' }
        const cfg = openConfig(sending, `channel_accounts:${acc.id}`)
        const lastMeta = last?.meta || {}
        const subject = replySubject((lastMeta.subject as string) || String(acc.config.default_subject || acc.name || ''))
        const parentId = String(lastMeta.email_message_id || '').replace(/^<|>$/g, '')
        const refs = [String(lastMeta.references || ''), parentId ? `<${parentId}>` : ''].filter(Boolean).join(' ').trim()
        const body = input.media ? `${text}\n\n${input.media.filename || input.media.type}: ${input.media.url}`.trim() : text
        const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap" dir="auto">${escapeHtml(body)}</div>`
        const r = await sendEmail(cfg, {
          to, toName: contact.name, subject, text: body, html,
          headers: parentId ? { 'In-Reply-To': `<${parentId}>`, References: refs } : undefined,
        })
        if (!r.ok) throw Object.assign(new Error(r.error), { permanent: r.permanent })
        providerId = r.providerMessageId
        meta = { ...meta, subject, ...(providerId ? { email_message_id: providerId } : {}) }
        break
      }
    }
  } catch (e) {
    const errText = acc.provider === 'meta' ? metaErrorText(e) : acc.provider === 'telegram' ? tgErrorText(e) : acc.channel === 'sms' ? smsErrorText(e) : String((e as Error)?.message || e).slice(0, 300)
    const saved = await insertMessage({
      user_id: input.ownerId, instance_id: null, contact_id: contact.id, wa_message_id: null, direction: 'outbound',
      type: input.media ? input.media.type : 'text', content: text, status: 'failed',
      media_url: input.media?.url || null, media_mime_type: input.media?.mime || null, media_filename: input.media?.filename || null,
      meta: { ...meta, error: errText }, channel: acc.channel, channel_account_id: acc.id,
    })
    console.error(`[channels] ${acc.channel} send failed:`, errText)
    return { ok: false, code: 'provider_error', error: errText, id: saved.id }
  }

  const saved = await insertMessage({
    user_id: input.ownerId, instance_id: null, contact_id: contact.id,
    wa_message_id: providerId ? storedMessageId(acc.id, providerId) : null, direction: 'outbound',
    type: input.media ? input.media.type : 'text', content: text, status: 'sent',
    media_url: input.media?.url || null, media_mime_type: input.media?.mime || null, media_filename: input.media?.filename || null,
    meta: { ...meta, ...(providerId ? { channel_message_id: providerId } : {}) }, channel: acc.channel, channel_account_id: acc.id,
  })
  await db.from('conversation_assignments').update({ last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', conv.id)
  await markConversationRead(db, input.ownerId, { id: conv.id })
  void emitWebhookEvent(input.ownerId, 'message_sent', { id: saved.id, channel: acc.channel, channel_account_id: acc.id, to, message: text, contact_id: contact.id, source: 'live_chat' })
  return { ok: true, id: saved.id, status: 'sent', mode }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Meta status receipts: read / delivered for our outbound messages of a thread. */
export async function applyMetaReceipt(acc: ChannelAccount, kind: 'read' | 'delivery', mids: string[], watermark: number | null): Promise<void> {
  const db = supabaseAdmin()
  const status = kind === 'read' ? 'read' : 'delivered'
  if (mids.length) {
    await db.from('messages').update({ status }).eq('user_id', acc.user_id).eq('channel_account_id', acc.id)
      .in('wa_message_id', mids.slice(0, 50).map(m => storedMessageId(acc.id, m))).eq('direction', 'outbound')
  } else if (watermark) {
    // Everything we sent on this account before the watermark (bounded to the last day).
    const since = new Date(Math.max(watermark - 24 * 3600 * 1000, 0)).toISOString()
    const upto = new Date(watermark).toISOString()
    await db.from('messages').update({ status }).eq('user_id', acc.user_id).eq('channel_account_id', acc.id)
      .eq('direction', 'outbound').in('status', kind === 'read' ? ['sent', 'delivered'] : ['sent']).gte('created_at', since).lte('created_at', upto)
  }
}
