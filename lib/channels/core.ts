// Unified inbox channels — pure logic (no I/O): webhook payload parsing,
// signature checks, the Meta messaging window, SMS segment counting and email
// reply clean-up. Unit-tested in tests/channels/core.test.ts.
import { createHmac, timingSafeEqual } from 'crypto'
import type { ExtraChannel } from './types'
import { metaWindow, smsSegments } from './rules'
import { isAutomatedEmail } from './bot-routing'

export { metaWindow, smsSegments }

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b)
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb)
}

/** One inbound (or echoed outbound) message, whatever the channel. */
export interface InboundMessage {
  /** Page id / Instagram account id / bot id / our number / our mailbox. */
  accountExternalId: string
  /** PSID / IGSID / Telegram chat id / sender phone digits / sender email. */
  senderId: string
  messageId: string
  text: string
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker'
  attachments: {
    type: 'image' | 'video' | 'audio' | 'document' | 'sticker'; url?: string; fileId?: string; filename?: string; mime?: string
    /** Email: the file's bytes, already received with the webhook. */
    data?: Buffer; size?: number; inline?: boolean
  }[]
  timestamp: number
  /** Sent by the business itself (Meta echo) — stored as outbound, no notification. */
  echo?: boolean
  name?: string | null
  username?: string | null
  /** Telegram: a shared contact card (phone) of the sender. */
  sharedPhone?: string | null
  /** Something the channel does not pass on (a poll, a story reaction …): stored as such, never answered by a bot. */
  unsupported?: boolean
  /** Email threading. */
  subject?: string | null
  inReplyTo?: string | null
  references?: string | null
  /** Email: auto-reply / bulk / no-reply mail (never answered by a bot or the AI). */
  automated?: boolean
  /** Email: files not kept (type / size / count), listed on the message. */
  skippedAttachments?: { filename: string | null; reason: string }[]
}

/** Text of a message whose content the channel does not give us; the inbox shows a sentence instead (components/inbox/utils isUnsupported). */
export const UNSUPPORTED = '[unsupported]'

const firstType = (atts: InboundMessage['attachments']): InboundMessage['type'] => (atts[0]?.type || 'text')

// ── Meta: Messenger + Instagram (Messenger Platform webhooks) ────────────────

export interface MetaStatus { accountExternalId: string; /** The customer whose thread it is about. */ customerId: string; kind: 'read' | 'delivery'; mids: string[]; watermark: number | null }

const META_ATT: Record<string, InboundMessage['attachments'][number]['type']> = {
  image: 'image', video: 'video', audio: 'audio', file: 'document', sticker: 'sticker', ig_reel: 'video', reel: 'video',
}

/**
 * `{ object: 'page' | 'instagram', entry: [{ id, messaging: [...] }] }` →
 * messages and read/delivery receipts. Story mentions, shares and other
 * attachment kinds are kept as text with their link.
 */
export function parseMetaWebhook(body: unknown): { channel: 'messenger' | 'instagram' | null; messages: InboundMessage[]; statuses: MetaStatus[] } {
  const b = (body || {}) as { object?: string; entry?: unknown[] }
  const channel = b.object === 'page' ? 'messenger' : b.object === 'instagram' ? 'instagram' : null
  const messages: InboundMessage[] = []
  const statuses: MetaStatus[] = []
  if (!channel || !Array.isArray(b.entry)) return { channel, messages, statuses }
  for (const raw of b.entry) {
    const entry = (raw || {}) as { id?: unknown; messaging?: unknown[] }
    const accountId = str(entry.id)
    for (const ev of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const e = (ev || {}) as Record<string, any>
      const sender = str(e.sender?.id)
      const recipient = str(e.recipient?.id)
      if (e.read) { statuses.push({ accountExternalId: accountId, customerId: sender, kind: 'read', mids: e.read.mid ? [str(e.read.mid)] : [], watermark: Number(e.read.watermark) || null }); continue }
      if (e.delivery) { statuses.push({ accountExternalId: accountId, customerId: sender, kind: 'delivery', mids: Array.isArray(e.delivery.mids) ? e.delivery.mids.map(str) : [], watermark: Number(e.delivery.watermark) || null }); continue }
      const m = e.message || (e.postback ? { mid: e.postback.mid || `postback-${e.timestamp}-${sender}`, text: e.postback.title || e.postback.payload } : null)
      if (!m || !m.mid) continue
      if (m.is_deleted) continue
      const echo = !!m.is_echo
      const attachments: InboundMessage['attachments'] = []
      const links: string[] = []
      for (const a of Array.isArray(m.attachments) ? m.attachments : []) {
        const kind = META_ATT[str(a?.type)]
        const url = str(a?.payload?.url)
        if (kind && url) attachments.push({ type: kind, url })
        else if (url) links.push(url)
      }
      // A kind Meta does not pass on, or a file without its address: the team still sees that something came.
      const text = [str(m.text), ...links].filter(Boolean).join('\n') 
      messages.push({
        accountExternalId: accountId,
        // For an echo the customer is the recipient.
        senderId: echo ? recipient : sender,
        messageId: str(m.mid),
        text,
        type: firstType(attachments),
        attachments,
        timestamp: Number(e.timestamp) || Date.now(),
        echo,
        ...(!text && !attachments.length ? { unsupported: true } : {}),
      })
    }
  }
  return { channel, messages, statuses }
}

/** Send API body for Messenger / Instagram (POST /{page-id}/messages). */
export function metaSendBody(recipientId: string, msg: { text?: string; attachment?: { type: 'image' | 'video' | 'audio' | 'file'; url: string } }, mode: 'standard' | 'human_agent') {
  return {
    recipient: { id: recipientId },
    messaging_type: mode === 'human_agent' ? 'MESSAGE_TAG' : 'RESPONSE',
    ...(mode === 'human_agent' ? { tag: 'HUMAN_AGENT' } : {}),
    message: msg.attachment
      ? { attachment: { type: msg.attachment.type, payload: { url: msg.attachment.url, is_reusable: false } } }
      : { text: msg.text || '' },
  }
}

// ── Telegram (Bot API updates) ───────────────────────────────────────────────

/** Updates about the chat itself: nothing the customer said. */
const TELEGRAM_SERVICE = [
  'pinned_message', 'message_auto_delete_timer_changed', 'migrate_to_chat_id', 'migrate_from_chat_id', 'connected_website', 'write_access_allowed',
  'proximity_alert_triggered', 'boost_added', 'chat_background_set', 'users_shared', 'chat_shared', 'new_chat_title', 'new_chat_photo', 'delete_chat_photo',
  'video_chat_scheduled', 'video_chat_started', 'video_chat_ended', 'video_chat_participants_invited', 'successful_payment', 'refunded_payment', 'giveaway_created', 'giveaway_completed',
]

/** Only private chats with a person (groups / channels / bots are ignored). */
export function parseTelegramUpdate(update: unknown, botId: string): InboundMessage | null {
  const u = (update || {}) as Record<string, any>
  const m = u.message
  if (!m || typeof m !== 'object') return null
  if (m.chat?.type !== 'private' || m.from?.is_bot) return null
  const attachments: InboundMessage['attachments'] = []
  if (Array.isArray(m.photo) && m.photo.length) {
    const biggest = [...m.photo].sort((a, b) => (Number(b.file_size) || 0) - (Number(a.file_size) || 0))[0]
    attachments.push({ type: 'image', fileId: str(biggest.file_id), mime: 'image/jpeg', size: Number(biggest.file_size) || undefined })
  }
  const add = (type: InboundMessage['type'], f: Record<string, unknown> | undefined, mime: string) => {
    if (f && type !== 'text') attachments.push({ type, fileId: str(f.file_id), filename: str(f.file_name) || undefined, mime: str(f.mime_type) || mime || undefined, size: Number(f.file_size) || undefined })
  }
  // A GIF comes with both fields, `animation` and `document`.
  if (m.animation) add('video', m.animation, 'video/mp4')
  else add('document', m.document, '')
  add('video', m.video, 'video/mp4')
  add('video', m.video_note, 'video/mp4')
  add('audio', m.voice, 'audio/ogg')
  add('audio', m.audio, 'audio/mpeg')
  if (m.sticker) attachments.push({ type: 'sticker', fileId: str(m.sticker.file_id), mime: 'image/webp' })
  const name = [str(m.from?.first_name), str(m.from?.last_name)].filter(Boolean).join(' ') || null
  // A contact card the person shared about THEMSELVES links the chat to their phone.
  const shared = m.contact && String(m.contact.user_id || '') === String(m.from?.id || '') ? str(m.contact.phone_number).replace(/\D/g, '') : ''
  let text = str(m.text) || str(m.caption)
  let unsupported = false
  const map = m.location ? `https://maps.google.com/?q=${Number(m.location.latitude)},${Number(m.location.longitude)}` : ''
  if (!text && m.venue) text = [str(m.venue.title), str(m.venue.address), map].filter(Boolean).join('\n')
  if (!text && map) text = map
  if (!text && shared) text = `+${shared}`
  // Someone else's card: text for the team, never the sender's own phone.
  if (!text && m.contact) text = [[str(m.contact.first_name), str(m.contact.last_name)].filter(Boolean).join(' '), str(m.contact.phone_number) ? `+${str(m.contact.phone_number).replace(/\D/g, '')}` : ''].filter(Boolean).join(' ')
  if (!text && m.dice) text = str(m.dice.emoji)
  if (!text && !attachments.length) {
    if (TELEGRAM_SERVICE.some(k => m[k] !== undefined)) return null
    unsupported = true
  }
  return {
    accountExternalId: botId,
    senderId: str(m.chat.id),
    messageId: str(m.message_id),
    text,
    type: firstType(attachments),
    attachments,
    timestamp: (Number(m.date) || Math.floor(Date.now() / 1000)) * 1000,
    name,
    username: str(m.from?.username) || null,
    sharedPhone: shared || null,
    ...(unsupported ? { unsupported } : {}),
  }
}

export const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/

// ── SMS: Twilio + Infobip ────────────────────────────────────────────────────

/**
 * X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + concat(sorted(key + value)))).
 * `url` is the full public URL Twilio called (scheme, host, path and query).
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string | string[]>): string {
  const data = Object.keys(params).sort().reduce((acc, k) => {
    const v = params[k]
    return acc + (Array.isArray(v) ? v.map(x => k + x).join('') : k + v)
  }, url)
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64')
}

export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, string | string[]>, header: unknown): boolean {
  if (!authToken || typeof header !== 'string' || !header) return false
  return safeEq(twilioSignature(authToken, url, params), header)
}

const digits = (v: unknown) => str(v).replace(/\D/g, '')

export function parseTwilioInbound(form: Record<string, unknown>): InboundMessage | null {
  const from = digits(form.From)
  const to = digits(form.To)
  const sid = str(form.MessageSid || form.SmsSid)
  if (!from || !sid) return null
  const attachments: InboundMessage['attachments'] = []
  const n = Math.min(10, Number(form.NumMedia) || 0)
  for (let i = 0; i < n; i++) {
    const url = str(form[`MediaUrl${i}`]); const mime = str(form[`MediaContentType${i}`])
    if (url) attachments.push({ type: mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document', url, mime })
  }
  return { accountExternalId: to, senderId: from, messageId: sid, text: str(form.Body), type: firstType(attachments), attachments, timestamp: Date.now() }
}

/** Infobip "forward to URL" inbound SMS: `{ results: [{ messageId, from, to, text, cleanText, receivedAt }] }`. */
export function parseInfobipInbound(body: unknown): InboundMessage[] {
  const results = Array.isArray((body as { results?: unknown[] })?.results) ? (body as { results: unknown[] }).results : []
  const out: InboundMessage[] = []
  for (const r of results) {
    const x = (r || {}) as Record<string, unknown>
    const from = digits(x.from)
    const id = str(x.messageId)
    if (!from || !id) continue
    out.push({
      accountExternalId: digits(x.to) || str(x.to), senderId: from, messageId: id,
      text: str(x.text) || str(x.cleanText), type: 'text', attachments: [],
      timestamp: Date.parse(str(x.receivedAt)) || Date.now(),
    })
  }
  return out
}

// ── Email (inbound parse webhooks) ───────────────────────────────────────────

/** `"Name" <a@b.c>` / `Name <a@b.c>` / `a@b.c` → parts (lower-cased address). */
export function parseAddress(raw: unknown): { email: string | null; name: string | null } {
  const s = str(raw).trim()
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  const email = (m ? m[2] : s).trim().toLowerCase()
  const name = m ? m[1].trim() || null : null
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? { email, name } : { email: null, name: null }
}

/** A header value from raw headers text ("Name: value\r\n …", folded lines joined). */
export function headerFrom(rawHeaders: string, name: string): string | null {
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ')
  const re = new RegExp(`^${name.replace(/[-]/g, '\\-')}:\\s*(.*)$`, 'im')
  const m = unfolded.match(re)
  return m ? m[1].trim() : null
}

/** Removes the quoted previous message from a plain-text reply. */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*>/.test(l)) break
    if (/^-{2,}\s*(Original Message|Forwarded message|الرسالة الأصلية)/i.test(l.trim())) break
    if (/^(On|Le|Am|El)\s.+(wrote|a écrit|schrieb|escribió)\s*:\s*$/i.test(l.trim())) break
    // "On Mon, … at …, Name <x@y>" wrapped over two lines before "wrote:"
    if (/^On\s.+/i.test(l.trim()) && /wrote:\s*$/i.test((lines[i + 1] || '').trim())) break
    if (/^في\s.+كتب\s*:?\s*$/.test(l.trim())) break
    if (/^\d{4}[-/.]\d{2}[-/.]\d{2}.+<[^>]+@[^>]+>.*:\s*$/.test(l.trim())) break
    out.push(l)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Mailgun webhook / route signature: hex HMAC-SHA256(signingKey, timestamp + token). */
export function verifyMailgunSignature(signingKey: string, timestamp: unknown, token: unknown, signature: unknown): boolean {
  if (!signingKey || !str(timestamp) || !str(token) || !str(signature)) return false
  const ts = Number(str(timestamp))
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 15 * 60) return false
  const expected = createHmac('sha256', signingKey).update(str(timestamp) + str(token)).digest('hex')
  return safeEq(expected, str(signature))
}

/**
 * Inbound email from the provider's parse webhook:
 *   mailgun   route "forward()" POST (form): sender, from, recipient, subject, body-plain, stripped-text, Message-Id, In-Reply-To, References
 *   sendgrid  Inbound Parse (multipart): from, to, subject, text, html, headers, envelope
 *   postmark  inbound JSON: FromFull, To, Subject, TextBody, StrippedTextReply, MessageID, Headers[]
 */
export function parseInboundEmail(provider: 'mailgun' | 'sendgrid' | 'postmark', body: Record<string, unknown>): InboundMessage | null {
  let from: { email: string | null; name: string | null }, to = '', subject = '', text = '', messageId = '', inReplyTo = '', references = ''
  let header: (n: string) => string = () => ''
  if (provider === 'mailgun') {
    from = parseAddress(body.from || body.sender)
    to = str(body.recipient)
    subject = str(body.subject)
    text = str(body['stripped-text']) || stripQuotedReply(str(body['body-plain']))
    messageId = str(body['Message-Id'] || body['message-id'])
    inReplyTo = str(body['In-Reply-To'])
    references = str(body.References)
    let pairs: unknown = []
    try { pairs = JSON.parse(str(body['message-headers']) || '[]') } catch { /* optional */ }
    header = n => {
      const hit = Array.isArray(pairs) ? (pairs as unknown[]).find(x => Array.isArray(x) && String(x[0]).toLowerCase() === n.toLowerCase()) as unknown[] | undefined : undefined
      return hit ? str(hit[1]) : str(body[n])
    }
  } else if (provider === 'sendgrid') {
    from = parseAddress(body.from)
    let env: { to?: string[] } = {}
    try { env = JSON.parse(str(body.envelope) || '{}') } catch { /* optional */ }
    to = (Array.isArray(env.to) && env.to[0]) || parseAddress(str(body.to).split(',')[0]).email || ''
    subject = str(body.subject)
    text = stripQuotedReply(str(body.text) || htmlToText(str(body.html)))
    const h = str(body.headers)
    messageId = headerFrom(h, 'Message-ID') || ''
    inReplyTo = headerFrom(h, 'In-Reply-To') || ''
    references = headerFrom(h, 'References') || ''
    header = n => headerFrom(h, n) || ''
  } else {
    const ff = (body.FromFull || {}) as { Email?: string; Name?: string }
    from = ff.Email ? { email: ff.Email.toLowerCase(), name: ff.Name || null } : parseAddress(body.From)
    to = parseAddress(str(body.OriginalRecipient) || str(body.To).split(',')[0]).email || ''
    subject = str(body.Subject)
    text = str(body.StrippedTextReply) || stripQuotedReply(str(body.TextBody) || htmlToText(str(body.HtmlBody)))
    const headers = Array.isArray(body.Headers) ? body.Headers as { Name?: string; Value?: string }[] : []
    const h = (n: string) => headers.find(x => String(x.Name || '').toLowerCase() === n.toLowerCase())?.Value || ''
    messageId = h('Message-ID') || str(body.MessageID)
    inReplyTo = h('In-Reply-To')
    references = h('References')
    header = h
  }
  if (!from.email) return null
  const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim().slice(0, 998)
  const mid = clean(messageId).replace(/^<|>$/g, '') || `${from.email}:${subject}:${text.length}:${Date.now()}`
  return {
    accountExternalId: parseAddress(to).email || to.toLowerCase(),
    senderId: from.email,
    messageId: mid.slice(0, 300),
    text: text.slice(0, 50000) || subject,
    type: 'text', attachments: [], timestamp: Date.now(),
    name: from.name, subject: clean(subject) || null,
    inReplyTo: clean(inReplyTo) || null, references: clean(references) || null,
    automated: isAutomatedEmail({
      sender: from.email, autoSubmitted: header('Auto-Submitted'), precedence: header('Precedence'),
      listId: header('List-Id'), xAutoResponse: header('X-Autoreply') || header('X-Autorespond') || header('X-Auto-Response-Suppress'),
    }),
  }
}

/** One file received with an inbound email webhook. */
export interface EmailFile { filename: string | null; mime: string | null; data: Buffer; size: number; inline?: boolean }

/**
 * Postmark JSON attachments (`Attachments: [{ Name, Content (base64), ContentType, ContentLength, ContentID }]`).
 * Mailgun / SendGrid post their files as multipart parts (collected by the webhook route).
 */
export function postmarkFiles(body: Record<string, unknown>, maxBytes: number): EmailFile[] {
  const list = Array.isArray(body.Attachments) ? body.Attachments as Record<string, unknown>[] : []
  const out: EmailFile[] = []
  for (const a of list.slice(0, 25)) {
    const b64 = str(a?.Content)
    // Base64 is 4/3 of the size: skip decoding what is clearly too large.
    const declared = Number(a?.ContentLength) || Math.floor(b64.length * 3 / 4)
    const inline = !!str(a?.ContentID)
    if (!b64 || b64.length > Math.ceil(maxBytes * 4 / 3) + 8) { out.push({ filename: str(a?.Name) || null, mime: str(a?.ContentType) || null, data: Buffer.alloc(0), size: declared, inline }); continue }
    const data = Buffer.from(b64, 'base64')
    out.push({ filename: str(a?.Name) || null, mime: str(a?.ContentType) || null, data, size: data.length, inline })
  }
  return out
}

/** Very small HTML → text for emails without a plain-text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** "Re: " subject for a reply (no "Re: Re:"). */
export function replySubject(subject: string | null | undefined): string {
  const s = String(subject || '').trim()
  return /^re\s*:/i.test(s) ? s : `Re: ${s}`.trim()
}

// ── Storage helpers ──────────────────────────────────────────────────────────

/** messages.wa_message_id is globally unique: channel ids are prefixed with the account. */
export const storedMessageId = (accountId: string, externalMessageId: string) => `${accountId}:${externalMessageId}`.slice(0, 500)

/** messages.type values accepted by the table's CHECK constraint. */
export function storedType(t: InboundMessage['type']): string {
  return t === 'sticker' ? 'sticker' : t
}

/** messages.content: the text, else a placeholder the inbox translates. */
export const contentOf = (m: Pick<InboundMessage, 'text' | 'type'>): string => m.text || (m.type === 'text' ? UNSUPPORTED : `[${m.type}]`)

/** Preview text used for notifications and the conversation list. */
export function previewOf(m: Pick<InboundMessage, 'text' | 'type'>): string {
  return contentOf(m).slice(0, 200)
}

/** Which channel an inbound SMS/email/Telegram webhook belongs to. */
export const WEBHOOK_KIND: Record<string, ExtraChannel> = { telegram: 'telegram', sms: 'sms', email: 'email' }
