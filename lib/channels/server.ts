// Unified inbox channels — server side: connected accounts, contact identities,
// inbound processing and replies. Every query is scoped to the account owner.
//
// Inbound (any channel) → find / create the contact through its channel
// identity (SMS → phone, email → address, Telegram shared contact → phone;
// otherwise a contact with a placeholder phone, see ./types) → messages row
// (channel, channel_account_id, instance_id NULL) → conversation (one per
// contact per channel account) → its files (./files.ts; what does not arrive in
// time follows later) → notification + outgoing webhook → the account's bots / AI (./bots.ts; all off unless the account turns them on
// in channel_accounts.bot_settings). SMS: a STOP / START keyword also updates
// the contact's subscription and is confirmed once (./sms-compliance).
// Every kept attachment is re-hosted and listed in messages.meta.attachments;
// the first one is also media_url. Email has its own limits (./email-attachments).
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { insertMessage } from '@/lib/message-insert'
import { notifyNewMessage } from '@/lib/notifications'
import { emitWebhookEvent, NO_AWAIT_WEBHOOK_SOURCES } from '@/lib/outgoing-webhooks'
import { recordContactSource } from '@/lib/crm/source'
import { mergePlan, type MergeableContact } from '@/lib/crm/core'
import { keepWaUserId } from '@/lib/wa-inbound/contact'
import { touchConversation } from '@/lib/inbox-access'
import { markConversationRead } from '@/lib/inbox-unread'
import { contentMatchesMime, sanitizeDisplayFilename, uploadMediaBuffer } from '@/lib/media-storage'
import { safeFetch } from '@/lib/security'
import { withTimeout } from '@/lib/raw-body'
import { appBaseUrl } from '@/lib/email'
import { isMissingDbObject } from '@/lib/db-compat'
import { sendEmail, openConfig, type EmailProviderConfig } from './email-transport'
import { CHANNEL_LIMITS, placeholderPhone, isPlaceholderPhone, type ExtraChannel } from './types'
import { contentOf, metaWindow, previewOf, replySubject, storedMessageId, storedType, type InboundMessage, type MetaStatus } from './core'
import { textApart, textSize } from './rules'
import { metaErrorText, metaProfile, metaSend } from './providers/meta'
import { tgErrorText, tgSend } from './providers/telegram'
import { infobipSend, smsErrorText, twilioSend, type InfobipCreds, type TwilioCreds } from './providers/sms'
import type { StoredAttachment } from './email-attachments'
import { fetchFiles, queueFiles, saveFiles, settleFiles, type FilesResult } from './files'
import { quoteHeader, quotePlain } from './bot-routing'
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
  /** Bots / AI on this account (migration 330; ./bot-routing normalizeBotSettings). */
  bot_settings?: unknown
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
  const { data, error } = await db.from('channel_accounts').select('*').eq('webhook_token', token).maybeSingle()
  if (error) throw error
  return (data as ChannelAccount | null) || null
}

/**
 * Accounts receiving a Meta webhook for this Page / Instagram id. Like the
 * WhatsApp webhook, an id connected by two different WABEK accounts is ignored.
 */
export async function metaAccounts(db: DB, channel: 'messenger' | 'instagram', externalId: string): Promise<ChannelAccount | null> {
  const { data, error } = await db.from('channel_accounts').select('*').eq('channel', channel).eq('external_id', externalId).neq('status', 'disabled').limit(5)
  if (error) throw error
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

interface ContactRow {
  id: string; phone: string; name: string | null; email: string | null; is_blocked: boolean | null; opted_out: boolean | null
  /** A contact just created: its contact_created webhook on the way (to be awaited, never rejects). */
  announced?: Promise<void>
}

async function insertContact(db: DB, acc: ChannelAccount, fields: { phone: string; name?: string | null; email?: string | null }): Promise<ContactRow | null> {
  const { data, error } = await db.from('contacts').insert({
    user_id: acc.user_id, phone: fields.phone, name: fields.name || null, email: fields.email || null, tags: [],
  }).select('id, phone, name, email, is_blocked, opted_out').maybeSingle()
  if (error) {
    // Same phone created concurrently → use it.
    const { data: again } = await db.from('contacts').select('id, phone, name, email, is_blocked, opted_out').eq('user_id', acc.user_id).eq('phone', fields.phone).maybeSingle()
    return (again as ContactRow | null) || null
  }
  const contact = data as (ContactRow & { announced?: Promise<void> }) | null
  if (data && contact) {
    await recordContactSource(db, acc.user_id, [data.id], 'other', { channel: acc.channel, channel_account_id: acc.id })
    contact.announced = emitWebhookEvent(acc.user_id, 'contact_created', { contact_id: data.id, phone: isPlaceholderPhone(data.phone) ? null : data.phone, email: data.email, name: data.name, source: `inbound_${acc.channel}` })
  }
  return contact
}

/** Folds a placeholder contact into the contact that owns the real phone (Telegram shared contact, hidden WhatsApp number). */
export async function mergeInto(db: DB, ownerId: string, primaryId: string, otherId: string): Promise<boolean> {
  const { data: rows } = await db.from('contacts').select('*').eq('user_id', ownerId).in('id', [primaryId, otherId])
  const primary = rows?.find(r => r.id === primaryId) as MergeableContact | undefined
  const other = rows?.find(r => r.id === otherId) as MergeableContact | undefined
  if (!primary || !other) return false
  const { error } = await db.rpc('crm_merge_contacts', { p_owner: ownerId, p_primary: primaryId, p_other: otherId, p_by: null, p_patch: mergePlan(primary, other) })
  if (error) { console.error('[channels] identity merge failed:', error.message); return false }
  await keepWaUserId(db, ownerId, primary, other)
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
      const { data } = await db.from('contacts').select(sel).eq('user_id', acc.user_id).ilike('email', msg.senderId.replace(/[\\%_]/g, c => `\\${c}`)).order('created_at', { ascending: true }).limit(1)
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

  const { announced } = contact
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
  return { contact: { ...contact, announced }, isNew }
}

// ── Media (other channels: ./files.ts) ─────────────────────────────────────────

/**
 * Email: every attachment received with the webhook (bytes already in hand,
 * selected by ./email-attachments) → media storage, strict allowlist + magic
 * bytes. A file whose content does not match its type is dropped.
 */
async function hostEmailAttachments(acc: ChannelAccount, msg: InboundMessage, ms: number): Promise<FilesResult> {
  const out: FilesResult = { stored: [], skipped: [], waiting: [] }
  await Promise.all(msg.attachments.map(async (a, i) => {
    if (!a.data?.length || !a.mime) return
    const filename = a.filename ? sanitizeDisplayFilename(a.filename) : null
    if (!contentMatchesMime(a.data, a.mime)) { out.skipped.push({ filename, reason: 'content' }); return }
    const up = await withTimeout(uploadMediaBuffer(a.data, { userId: acc.user_id, mimeType: a.mime, filename: filename || undefined, strict: true }), ms, null)
    if (up) out.stored[i] = { url: up.url, mime: up.mimeType, filename, size: a.data.length }
    else out.skipped.push({ filename, reason: 'storage' })
  }))
  out.stored = out.stored.filter(Boolean)
  return out
}

// ── Conversations ────────────────────────────────────────────────────────────

export async function upsertChannelConversation(db: DB, acc: ChannelAccount, contactId: string, opts: { reopen: boolean }): Promise<string | null> {
  return touchConversation(db, { owner_id: acc.user_id, contact_id: contactId, instance_id: null, channel: acc.channel, channel_account_id: acc.id }, opts)
}

// ── Inbound ──────────────────────────────────────────────────────────────────

export type InboundOutcome = 'stored' | 'duplicate' | 'blocked' | 'failed' | 'ignored'

/** Time an inbound webhook may spend on one message before it must answer (bots queue what does not fit). */
const INBOUND_BUDGET_MS = 7000

export async function handleChannelInbound(acc: ChannelAccount, msg: InboundMessage, opts: { deadline?: number } = {}): Promise<InboundOutcome> {
  const deadline = opts.deadline || Date.now() + INBOUND_BUDGET_MS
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

  // The message first: whatever happens to its files, it is in the inbox. `files_pending` = still on their way.
  const attached = msg.attachments.filter(a => a.data || a.url || a.fileId)
  const content = contentOf(msg)
  const { id, error, duplicate } = await insertMessage({
    user_id: acc.user_id, instance_id: null, contact_id: contact.id,
    wa_message_id: storedId, direction: msg.echo ? 'outbound' : 'inbound',
    type: attached.length ? storedType(msg.type) : 'text', content,
    status: msg.echo ? 'sent' : 'delivered',
    meta: {
      channel_message_id: msg.messageId,
      ...(msg.echo ? { source: 'channel_echo' } : {}),
      ...(msg.subject ? { subject: msg.subject } : {}),
      ...(msg.inReplyTo ? { in_reply_to: msg.inReplyTo } : {}),
      ...(msg.references ? { references: msg.references } : {}),
      ...(acc.channel === 'email' ? { email_message_id: msg.messageId } : {}),
      ...(msg.automated ? { automated: true } : {}),
      ...(attached.length ? { files_pending: attached.length } : {}),
      ...(msg.skippedAttachments?.length ? { attachments_skipped: msg.skippedAttachments.slice(0, 25) } : {}),
    },
    channel: acc.channel, channel_account_id: acc.id,
  })
  if (duplicate) return 'duplicate'
  if (error) { console.error(`[channels] ${acc.channel} message save failed:`, error); return 'failed' }

  const conversationId = await upsertChannelConversation(db, acc, contact.id, { reopen: !msg.echo })
  let files: StoredAttachment[] = []
  let media: { url: string; mime: string | null; filename: string | null } | null = null
  let mediaType: string | null = null
  let late = 0
  if (attached.length && id) {
    const ms = Math.max(1000, deadline - 1500 - Date.now())
    const email = acc.channel === 'email'
    const queued = !email && await queueFiles(db, acc, id, attached)
    const got = email ? await hostEmailAttachments(acc, msg, ms) : await fetchFiles(acc, attached, ms)
    if (got.waiting.length && !queued) {
      got.skipped.push(...got.waiting.map(f => ({ filename: f.filename || null, reason: 'download' })))
      got.waiting = []
    }
    files = got.stored
    late = got.waiting.length
    try {
      const saved = await saveFiles(db, id, got)
      if (saved?.url) { media = { url: saved.url, mime: saved.mime, filename: saved.filename }; mediaType = saved.type }
      if (queued) await settleFiles(db, id, got.waiting)
    } catch (e) { console.error('[channels] files not saved:', (e as Error)?.message) }
  }
  // SMS STOP / START: stored like any message above, then the subscription
  // change + one confirmation. Nothing else answers it.
  const smsKeyword = !msg.echo && acc.channel === 'sms' ? await handleSmsOptKeyword(db, acc, contact, msg) : null
  if (!msg.echo) {
    await markAccount(db, acc.id, { last_inbound_at: new Date().toISOString(), ...(acc.status === 'error' ? { status: 'active', last_error: null } : {}) })
    const who = contact.name || msg.name || msg.username || msg.senderId
    await notifyNewMessage(acc.user_id, who, previewOf(msg), null, contact.id, acc.id)
    await emitWebhookEvent(acc.user_id, 'message_received', {
      id, message_id: msg.messageId, channel: acc.channel, channel_account_id: acc.id, from: msg.senderId,
      name: contact.name || msg.name || null, message: files.length ? msg.text : content, type: msg.type, media_url: media?.url || null, contact_id: contact.id,
      ...(files.length > 1 ? { attachments: files.map(f => ({ url: f.url, mime: f.mime, filename: f.filename })) } : {}),
      ...(late ? { files_pending: late } : {}),
    })
    // Customer files library (crm-support): the first file of the message.
    if (media && id) await (await import('@/lib/crm-support/files')).recordChatMedia({ ownerId: acc.user_id, contactId: contact.id, messageId: id, url: media.url, mimeType: media.mime, filename: media.filename })
    // Bots / AI chosen for this account (./bots.ts). Never throws.
    if (conversationId && id) {
      const { runChannelBots } = await import('./bots')
      await runChannelBots({
        acc, contact: { id: contact.id, phone: contact.phone, name: contact.name || msg.name || null, opted_out: contact.opted_out === true || smsKeyword === 'opt_out' },
        msg, messageRowId: id, conversationId, content, mediaType: mediaType || (msg.type === 'text' ? null : msg.type), mediaUrl: media?.url || null, deadline, smsKeywordHandled: !!smsKeyword,
      })
    }
  }
  await contact.announced
  return 'stored'
}

/**
 * Should the webhook answer with an error, so that the channel sends the message again? Only when it
 * was not stored, and only for a while: Telegram holds back everything after a refused message.
 */
export const askAgain = (outcome: InboundOutcome, msg: Pick<InboundMessage, 'timestamp'>): boolean =>
  outcome === 'failed' && Date.now() - msg.timestamp < 15 * 60_000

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
  /**
   * Automated message (chatbot / AI / AI agent, ./bots.ts; journeys): stored with
   * this meta.source (the inbox shows the bot / AI badge), no sender, the thread is
   * not marked read, and on Instagram / Messenger only inside the standard 24 h
   * window (the HUMAN_AGENT tag is for people only).
   */
  source?: 'chatbot' | 'ai_assistant' | 'notification' | 'journey'
  extraMeta?: Record<string, unknown>
  /** Email: quote the customer's last message under the reply ("On …, X wrote:"). */
  quoteLast?: boolean
  /** Email: subject of a new thread. Ignored while the customer has written in it: a reply keeps their subject. */
  subject?: string | null
  /** Email: more files (the inbox sends one per reply today; the API up to 5). */
  attachments?: NonNullable<SendInput['media']>[]
}
export type SendOutcome =
  | {
      ok: true; id: string; status: 'sent'; mode?: string
      /** The file and its text went as two messages (./rules textApart): id is the text's, or the file's when the text was refused. */
      file_id?: string; text_error?: { code: string; error?: string; id?: string }
    }
  | { ok: false; code: 'not_found' | 'account_disabled' | 'no_identity' | 'outside_window' | 'too_long' | 'empty' | 'no_attachments' | 'attachment_failed' | 'file_too_large' | 'opted_out' | 'account_suspended' | 'provider_error' | 'not_migrated'; error?: string; id?: string }

/** Max files on one email reply. */
export const EMAIL_REPLY_MAX_FILES = 5

/** Our stored file (media storage) → bytes for an email attachment or a Telegram upload, within the channel's size cap. */
async function fetchAttachment(m: NonNullable<SendInput['media']>, maxBytes: number): Promise<{ filename: string; contentType: string; content: Buffer } | 'too_large' | null> {
  try {
    const r = await safeFetch(m.url, { timeoutMs: 20000, maxBytes, httpsOnly: true })
    if (r.status < 200 || r.status >= 300 || !r.body?.length) return null
    const contentType = (m.mime || r.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim()
    const ext = contentType.split('/')[1]?.replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin'
    return { filename: sanitizeDisplayFilename(m.filename, `${m.type}.${ext}`), contentType, content: r.body }
  } catch (e) {
    if (/too large/i.test(String((e as Error)?.message))) return 'too_large'
    console.error('[channels] attachment fetch failed:', (e as Error)?.message)
    return null
  }
}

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
  if (await isAccountSuspended(input.ownerId)) return { ok: false, code: 'account_suspended' }

  const limits = CHANNEL_LIMITS[acc.channel]
  const automated = !!input.source
  let text = String(input.text || '').trim()
  // Every file of this send: `media` first, then `attachments` (email only takes more than one).
  const files = [...(input.media ? [input.media] : []), ...(input.attachments || [])]
  if (!text && !files.length) return { ok: false, code: 'empty' }
  if (textSize(acc.channel, text) > limits.maxText) return { ok: false, code: 'too_long', error: String(limits.maxText) }
  if (files.length && !limits.attachments) return { ok: false, code: 'no_attachments' }
  if (files.length > (acc.channel === 'email' ? EMAIL_REPLY_MAX_FILES : 1)) return { ok: false, code: 'no_attachments', error: 'too_many' }
  const media = files[0]
  if (media && textApart(acc.channel, text)) {
    // Two messages for the customer are two messages here, each with its own id and status.
    const file = await sendOnChannel({ ...input, text: '' })
    if (!file.ok) return file
    const words = await sendOnChannel({ ...input, media: undefined, attachments: undefined, text })
    return words.ok ? { ...words, file_id: file.id } : { ...file, file_id: file.id, text_error: { code: words.code, error: words.error, id: words.id } }
  }

  const { data: contact } = await db.from('contacts').select('id, phone, email, name, opted_out').eq('id', conv.contact_id).eq('user_id', input.ownerId).maybeSingle()
  if (!contact) return { ok: false, code: 'not_found' }
  const { data: ident } = await db.from('channel_identities').select('external_id').eq('channel_account_id', acc.id).eq('contact_id', contact.id).order('last_seen_at', { ascending: false, nullsFirst: false }).limit(1)
  let to: string | null = ident?.[0]?.external_id || null
  if (!to && acc.channel === 'sms' && !isPlaceholderPhone(contact.phone)) to = String(contact.phone).replace(/\D/g, '')
  if (!to && acc.channel === 'email' && contact.email) to = String(contact.email).toLowerCase()
  if (!to) return { ok: false, code: 'no_identity' }
  if (acc.channel === 'sms' && contact.opted_out) return { ok: false, code: 'opted_out' }
  if ((input.marketing || (automated && input.source !== 'notification')) && contact.opted_out) return { ok: false, code: 'opted_out' }
  if (input.marketing && acc.channel === 'sms') {
    text = withSmsOptOutLine(text, await contactSmsLang(db, input.ownerId, contact.id, input.lang))
    if (text.length > limits.maxText) return { ok: false, code: 'too_long', error: String(limits.maxText) }
  }

  // Last inbound message of this thread: Meta window, email threading / quoting.
  const { data: lastIn } = await db.from('messages').select('created_at, meta, content')
    .eq('user_id', input.ownerId).eq('contact_id', contact.id).eq('channel_account_id', acc.id).eq('direction', 'inbound')
    .order('created_at', { ascending: false }).limit(1)
  const last = lastIn?.[0] as { created_at: string; meta: Record<string, unknown> | null; content: string | null } | undefined

  let providerId: string | null = null
  let mode: string | undefined
  let meta: Record<string, unknown> = {
    ...(automated ? { source: input.source, sent_by: null } : { source: 'live_chat', sent_by: input.actorId }),
    ...(input.marketing ? { marketing: true } : {}), ...(input.extraMeta || {}),
  }
  if (files.length > 1 || (acc.channel === 'email' && files.length)) {
    meta = { ...meta, attachments: files.map(f => ({ url: f.url, mime: f.mime || 'application/octet-stream', filename: f.filename || null, size: 0 })) }
  }
  try {
    switch (acc.channel) {
      case 'instagram':
      case 'messenger': {
        const w = metaWindow(last?.created_at)
        if (w.mode === 'closed' || (automated && w.mode !== 'standard')) return { ok: false, code: 'outside_window' }
        mode = w.mode
        const token = secretOf(acc, 'page_token')
        const pageId = String(acc.config.page_id || acc.external_id)
        if (!token) return { ok: false, code: 'account_disabled' }
        providerId = await metaSend(pageId, token, to, media ? { attachment: { type: media.type === 'document' ? 'file' : media.type, url: media.url } } : { text }, w.mode)
        meta = { ...meta, messaging_mode: w.mode }
        break
      }
      case 'telegram': {
        const token = secretOf(acc, 'bot_token')
        if (!token) return { ok: false, code: 'account_disabled' }
        const file = media ? await fetchAttachment(media, limits.maxBytes) : undefined
        if (file === 'too_large') return { ok: false, code: 'file_too_large', error: megabytes(limits.maxBytes) }
        if (file === null) return { ok: false, code: 'attachment_failed', error: media?.filename || media?.type }
        providerId = await tgSend(token, to, { text, file })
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
        const own = String(acc.config.default_subject || acc.name || '')
        // Only an answer is a "Re:". A thread we started keeps the subject of our last mail.
        const subject = last ? replySubject((lastMeta.subject as string) || own)
          : (String(input.subject || '').replace(/\s+/g, ' ').trim().slice(0, 200) || await lastSubject(db, input.ownerId, contact.id, acc.id) || own)
        const parentId = String(lastMeta.email_message_id || '').replace(/^<|>$/g, '')
        const refs = [String(lastMeta.references || ''), parentId ? `<${parentId}>` : ''].filter(Boolean).join(' ').trim()
        // Real attachments (fetched from our storage), within the channel's size cap in total.
        const attachments: { filename: string; contentType: string; content: Buffer }[] = []
        let total = 0
        for (const f of files) {
          const a = await fetchAttachment(f, limits.maxBytes - total)
          if (a === 'too_large') return { ok: false, code: 'file_too_large', error: megabytes(limits.maxBytes) }
          if (!a) return { ok: false, code: 'attachment_failed', error: f.filename || f.type }
          total += a.content.length
          attachments.push(a)
        }
        meta = { ...meta, ...(attachments.length ? { attachments: files.map((f, i) => ({ url: f.url, mime: attachments[i].contentType, filename: attachments[i].filename, size: attachments[i].content.length })) } : {}) }
        const quote = input.quoteLast && last?.content && !/^\[[a-z]+\]$/.test(last.content)
          ? quotePlain(last.content, quoteHeader({ at: last.created_at, name: contact.name, email: to }))
          : ''
        const body = [text, quote].filter(Boolean).join('\n\n')
        const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap" dir="auto">${escapeHtml(text)}</div>`
          + (quote ? `<br><div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#555">${escapeHtml(quote.split('\n')[0])}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex;color:#555;white-space:pre-wrap" dir="auto">${escapeHtml(String(last?.content || '').slice(0, 4000))}</blockquote>` : '')
        const r = await sendEmail(cfg, {
          to, toName: contact.name, subject, text: body || ' ', html,
          headers: {
            ...(parentId ? { 'In-Reply-To': `<${parentId}>`, References: refs } : {}),
            // RFC 3834: automatic answers say so (and other auto-responders then stay quiet).
            ...(automated ? { 'Auto-Submitted': 'auto-replied' } : {}),
          },
          ...(attachments.length ? { attachments } : {}),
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
      type: media ? media.type : 'text', content: text, status: 'failed',
      media_url: media?.url || null, media_mime_type: media?.mime || null, media_filename: media?.filename || null,
      meta: { ...meta, error: errText }, channel: acc.channel, channel_account_id: acc.id,
    })
    console.error(`[channels] ${acc.channel} send failed:`, errText)
    return { ok: false, code: 'provider_error', error: errText, id: saved.id }
  }

  if (providerId) meta = { ...meta, channel_message_id: providerId }
  const saved = await insertMessage({
    user_id: input.ownerId, instance_id: null, contact_id: contact.id,
    wa_message_id: providerId ? storedMessageId(acc.id, providerId) : null, direction: 'outbound',
    type: media ? media.type : 'text', content: text, status: 'sent',
    media_url: media?.url || null, media_mime_type: media?.mime || null, media_filename: media?.filename || null,
    meta, channel: acc.channel, channel_account_id: acc.id,
  })
  if (saved.duplicate && providerId) {
    // Instagram / Messenger echo our own message back. When handleChannelInbound stored
    // the echo first, that row does not say who sent it: complete it.
    const { data: echo } = await db.from('messages').update({ meta }).eq('user_id', input.ownerId)
      .eq('wa_message_id', storedMessageId(acc.id, providerId)).select('id').maybeSingle()
    if (echo) saved.id = echo.id
  }
  await db.from('conversation_assignments').update({ last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', conv.id)
  // A bot answering does not mean a person read the thread.
  if (!automated) await markConversationRead(db, input.ownerId, { id: conv.id })
  const announced = emitWebhookEvent(input.ownerId, 'message_sent', { id: saved.id, channel: acc.channel, channel_account_id: acc.id, to, message: text, contact_id: contact.id, source: automated ? input.source : 'live_chat' })
  if (!input.source || !NO_AWAIT_WEBHOOK_SOURCES.has(input.source)) await announced
  return { ok: true, id: saved.id, status: 'sent', mode }
}

const megabytes = (bytes: number) => String(Math.floor(bytes / (1024 * 1024)))

/** Subject of our last mail to this contact from this mailbox. */
async function lastSubject(db: DB, ownerId: string, contactId: string, accountId: string): Promise<string> {
  const { data } = await db.from('messages').select('meta').eq('user_id', ownerId).eq('contact_id', contactId).eq('channel_account_id', accountId)
    .eq('direction', 'outbound').neq('status', 'failed').order('created_at', { ascending: false }).limit(1)
  const subject = (data?.[0]?.meta as { subject?: unknown } | null)?.subject
  return typeof subject === 'string' ? subject : ''
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Meta's receipts: read / delivered, for our messages to the customer the receipt is about.
 * They may arrive in any order: a late "delivered" does not take back "read".
 */
export async function applyMetaReceipt(acc: ChannelAccount, r: Pick<MetaStatus, 'customerId' | 'kind' | 'mids' | 'watermark'>): Promise<void> {
  const db = supabaseAdmin()
  const { data: who } = await db.from('channel_identities').select('contact_id').eq('channel_account_id', acc.id).eq('external_id', r.customerId).maybeSingle()
  if (!who?.contact_id) return
  const read = r.kind === 'read'
  const ours = () => db.from('messages').update({ status: read ? 'read' : 'delivered' }).eq('user_id', acc.user_id).eq('channel_account_id', acc.id)
    .eq('contact_id', who.contact_id).eq('direction', 'outbound').in('status', read ? ['sent', 'delivered'] : ['sent'])
  const mids = r.mids.slice(0, 50).map(m => storedMessageId(acc.id, m))
  if (mids.length && !read) { await ours().in('wa_message_id', mids); return }
  // "Read" names the last message seen (Instagram) or a time (Messenger): everything before it was seen too.
  let upto = r.watermark ? new Date(r.watermark).toISOString() : null
  if (mids.length) {
    const { data: m } = await db.from('messages').select('created_at').eq('wa_message_id', mids[0]).eq('user_id', acc.user_id).maybeSingle()
    upto = m?.created_at || null
  }
  if (!upto) return
  await ours().gte('created_at', new Date(Date.parse(upto) - 7 * 24 * 3600 * 1000).toISOString()).lte('created_at', upto)
}
