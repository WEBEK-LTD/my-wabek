// Outgoing email through the ACCOUNT's own provider (never WABEK's platform
// mailer in lib/email.ts). Server-side only. Used by the email channel of the
// unified inbox (lib/channels) and by email marketing (lib/email-marketing).
//
//   smtp      nodemailer → the account's mailbox (host must resolve to a public IP)
//   sendgrid  POST https://api.sendgrid.com/v3/mail/send          (Bearer API key)
//   mailgun   POST https://api[.eu].mailgun.net/v3/{domain}/messages (Basic api:key)
//   ses       POST https://email.{region}.amazonaws.com/v2/email/outbound-emails (SigV4)
//
// Every function returns a result object and never throws.
import { createHash, createHmac } from 'crypto'
import { assertPublicUrl } from '@/lib/security'
import { decryptSecret, encryptSecret, isEncrypted } from '@/lib/secret-box'

export const EMAIL_PROVIDERS = ['smtp', 'sendgrid', 'mailgun', 'ses'] as const
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number]

export interface EmailProviderConfig {
  provider: EmailProvider
  from_email: string
  from_name?: string | null
  reply_to?: string | null
  smtp?: { host: string; port: number; secure: boolean; user: string; pass: string }
  sendgrid?: { api_key: string }
  mailgun?: { api_key: string; domain: string; region: 'us' | 'eu' }
  ses?: { access_key_id: string; secret_access_key: string; region: string }
}

export interface OutgoingEmail {
  to: string
  toName?: string | null
  subject: string
  html?: string | null
  text?: string | null
  /** Extra headers (List-Unsubscribe, In-Reply-To, References …). */
  headers?: Record<string, string>
  replyTo?: string | null
  /** Provider tags / custom args (campaign id, recipient id) for event webhooks. */
  meta?: Record<string, string>
  /** Files sent with the message (inbox email replies). */
  attachments?: EmailAttachment[]
}

export interface EmailAttachment { filename: string; contentType: string; content: Buffer }

/** Attachment file name safe for a MIME header / provider field. */
export const attachmentName = (n: string) => String(n || 'file').replace(/[\r\n"\\/<>:|?*\u0000-\u001f]/g, '_').trim().slice(0, 150) || 'file'

export type SendResult = { ok: true; providerMessageId: string | null } | { ok: false; error: string; permanent?: boolean }

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/
export const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v.trim())
export const normEmail = (v: unknown): string | null => (isEmail(v) ? String(v).trim().toLowerCase() : null)

/** "Name <a@b.c>" with the display name quoted and stripped of header-breaking characters. */
export function formatAddress(email: string, name?: string | null): string {
  const n = String(name || '').replace(/[\r\n"<>]/g, '').trim().slice(0, 120)
  return n ? `"${n}" <${email}>` : email
}

/** Header values may never carry CR/LF (header injection). */
export const cleanHeader = (v: string) => String(v).replace(/[\r\n]+/g, ' ').slice(0, 998)

/** Validation of a config before it is saved. Returns an error key or null. */
export function validateProviderConfig(c: Partial<EmailProviderConfig>): string | null {
  if (!c || !EMAIL_PROVIDERS.includes(c.provider as EmailProvider)) return 'provider'
  if (!isEmail(c.from_email)) return 'from_email'
  if (c.reply_to && !isEmail(c.reply_to)) return 'reply_to'
  switch (c.provider) {
    case 'smtp': {
      const s = c.smtp
      if (!s || !/^[a-z0-9.-]{3,253}$/i.test(s.host || '')) return 'smtp_host'
      if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) return 'smtp_port'
      if (!s.user || !s.pass) return 'smtp_auth'
      return null
    }
    case 'sendgrid': return c.sendgrid?.api_key && /^SG\.[\w-]+\.[\w-]+$/.test(c.sendgrid.api_key) ? null : 'sendgrid_key'
    case 'mailgun': {
      const m = c.mailgun
      if (!m?.api_key) return 'mailgun_key'
      if (!m.domain || !/^[a-z0-9.-]{3,253}$/i.test(m.domain)) return 'mailgun_domain'
      return null
    }
    case 'ses': {
      const s = c.ses
      if (!s?.access_key_id || !/^[A-Z0-9]{16,128}$/.test(s.access_key_id)) return 'ses_key'
      if (!s.secret_access_key) return 'ses_secret'
      if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(s.region || '')) return 'ses_region'
      return null
    }
  }
  return 'provider'
}

// ── AWS Signature V4 (pure; used for SES) ──────────────────────────────────

const sha256hex = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest()

export function amzDate(d: Date): { amz: string; day: string } {
  const iso = d.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amz: iso, day: iso.slice(0, 8) }
}

/**
 * Authorization header for a JSON POST (SigV4, single-chunk payload).
 * Signed headers: content-type;host;x-amz-date.
 */
export function sigV4(opts: {
  method: string; host: string; path: string; region: string; service: string
  body: string; accessKeyId: string; secretAccessKey: string; now?: Date; contentType?: string
}): { authorization: string; amzDate: string } {
  const { amz, day } = amzDate(opts.now || new Date())
  const ct = opts.contentType || 'application/json'
  const canonicalHeaders = `content-type:${ct}\nhost:${opts.host}\nx-amz-date:${amz}\n`
  const signedHeaders = 'content-type;host;x-amz-date'
  const canonicalRequest = [opts.method, opts.path, '', canonicalHeaders, signedHeaders, sha256hex(opts.body)].join('\n')
  const scope = `${day}/${opts.region}/${opts.service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256hex(canonicalRequest)].join('\n')
  const kDate = hmac(`AWS4${opts.secretAccessKey}`, day)
  const kRegion = hmac(kDate, opts.region)
  const kService = hmac(kRegion, opts.service)
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    amzDate: amz,
  }
}

// ── Provider request builders (pure; unit-tested) ──────────────────────────

export function sendgridBody(c: EmailProviderConfig, m: OutgoingEmail) {
  const content: { type: string; value: string }[] = []
  if (m.text) content.push({ type: 'text/plain', value: m.text })
  if (m.html) content.push({ type: 'text/html', value: m.html })
  const headers = m.headers && Object.keys(m.headers).length
    ? Object.fromEntries(Object.entries(m.headers).map(([k, v]) => [k, cleanHeader(v)])) : undefined
  return {
    personalizations: [{ to: [{ email: m.to, ...(m.toName ? { name: m.toName } : {}) }], ...(m.meta ? { custom_args: m.meta } : {}) }],
    from: { email: c.from_email, ...(c.from_name ? { name: c.from_name } : {}) },
    ...((m.replyTo || c.reply_to) ? { reply_to: { email: (m.replyTo || c.reply_to) as string } } : {}),
    subject: cleanHeader(m.subject),
    content: content.length ? content : [{ type: 'text/plain', value: ' ' }],
    ...(headers ? { headers } : {}),
    ...(m.attachments?.length ? {
      attachments: m.attachments.map(a => ({ content: a.content.toString('base64'), filename: attachmentName(a.filename), type: a.contentType, disposition: 'attachment' })),
    } : {}),
  }
}

export function mailgunForm(c: EmailProviderConfig, m: OutgoingEmail): URLSearchParams {
  const f = new URLSearchParams()
  f.set('from', formatAddress(c.from_email, c.from_name))
  f.set('to', formatAddress(m.to, m.toName))
  f.set('subject', cleanHeader(m.subject))
  if (m.text) f.set('text', m.text)
  if (m.html) f.set('html', m.html)
  const reply = m.replyTo || c.reply_to
  if (reply) f.set('h:Reply-To', reply)
  for (const [k, v] of Object.entries(m.headers || {})) f.set(`h:${k}`, cleanHeader(v))
  for (const [k, v] of Object.entries(m.meta || {})) f.set(`v:${k}`, v)
  return f
}

/** Mailgun with files: the same fields as multipart/form-data plus one `attachment` part per file. */
export function mailgunMultipart(c: EmailProviderConfig, m: OutgoingEmail): FormData {
  const fd = new FormData()
  mailgunForm(c, m).forEach((v, k) => fd.append(k, v))
  for (const a of m.attachments || []) fd.append('attachment', new Blob([new Uint8Array(a.content)], { type: a.contentType }), attachmentName(a.filename))
  return fd
}

export function sesBody(c: EmailProviderConfig, m: OutgoingEmail) {
  const body: Record<string, unknown> = {}
  if (m.text) body.Text = { Data: m.text, Charset: 'UTF-8' }
  if (m.html) body.Html = { Data: m.html, Charset: 'UTF-8' }
  const headers = Object.entries(m.headers || {}).map(([Name, Value]) => ({ Name, Value: cleanHeader(Value) }))
  const reply = m.replyTo || c.reply_to
  return {
    FromEmailAddress: formatAddress(c.from_email, c.from_name),
    Destination: { ToAddresses: [formatAddress(m.to, m.toName)] },
    ...(reply ? { ReplyToAddresses: [reply] } : {}),
    Content: {
      Simple: {
        Subject: { Data: cleanHeader(m.subject), Charset: 'UTF-8' },
        Body: Object.keys(body).length ? body : { Text: { Data: ' ', Charset: 'UTF-8' } },
        // verify: custom headers on Simple content (SESv2 MessageHeader list)
        ...(headers.length ? { Headers: headers } : {}),
        // verify: SESv2 Simple content Attachments (RawContent base64, FileName, ContentType, ContentDisposition)
        ...(m.attachments?.length ? {
          Attachments: m.attachments.map(a => ({
            RawContent: a.content.toString('base64'), FileName: attachmentName(a.filename), ContentType: a.contentType,
            ContentDisposition: 'ATTACHMENT', ContentTransferEncoding: 'BASE64',
          })),
        } : {}),
      },
    },
    // SES tag values allow [A-Za-z0-9_-] only
    ...(m.meta ? { EmailTags: Object.entries(m.meta).map(([Name, Value]) => ({ Name, Value: String(Value).replace(/[^\w-]/g, '_').slice(0, 256) })) } : {}),
  }
}

/** Permanent = do not retry (bad address / rejected credentials). */
const permanentStatus = (s: number) => s === 400 || s === 401 || s === 403 || s === 404 || s === 422

async function postJson(url: string, headers: Record<string, string>, body: string, timeoutMs = 15000): Promise<{ status: number; text: string; headers: Headers }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { method: 'POST', headers, body, signal: ctrl.signal })
    return { status: r.status, text: await r.text().catch(() => ''), headers: r.headers }
  } finally { clearTimeout(t) }
}

/** POST with a ready body (FormData sets its own multipart Content-Type). */
async function postBody(url: string, headers: Record<string, string>, body: FormData, timeoutMs = 15000): Promise<{ status: number; text: string; headers: Headers }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { method: 'POST', headers, body, signal: ctrl.signal })
    return { status: r.status, text: await r.text().catch(() => ''), headers: r.headers }
  } finally { clearTimeout(t) }
}

type SmtpTransport = { sendMail: (m: Record<string, unknown>) => Promise<{ messageId?: string }>; close: () => void }

/** `pool`: connections kept open for several emails (0 = one email, then closed). */
async function openSmtp(s: NonNullable<EmailProviderConfig['smtp']>, timeoutMs: number, pool: number): Promise<SmtpTransport> {
  const nodemailer = (await import('nodemailer')).default
  return nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.secure, auth: { user: s.user, pass: s.pass },
    connectionTimeout: timeoutMs, greetingTimeout: Math.min(timeoutMs, 10000), socketTimeout: Math.round(timeoutMs * 4 / 3),
    ...(pool ? { pool: true, maxConnections: pool, maxMessages: 200 } : {}),
  } as never) as unknown as SmtpTransport
}

/** Emails that a mail server / provider API takes at the same time. */
export const sendLanes = (p: EmailProvider) => (p === 'smtp' ? 3 : 5)

/**
 * For many emails in a row: a mail server gets a few connections that stay
 * open (one login per email is slow, and mailboxes lock after many logins).
 */
export function openMailer(c: EmailProviderConfig, opts: { timeoutMs?: number } = {}): { send: (m: OutgoingEmail, fromName?: string | null) => Promise<SendResult>; close: () => void } {
  let smtp: Promise<SmtpTransport> | null = null
  return {
    send: (m, fromName) => sendEmail(fromName ? { ...c, from_name: fromName } : c, m, {
      timeoutMs: opts.timeoutMs,
      smtp: () => (smtp ||= openSmtp(c.smtp!, opts.timeoutMs || 15000, sendLanes('smtp'))),
    }),
    close: () => { void smtp?.then(t => t.close()).catch(() => {}) },
  }
}

export async function sendEmail(c: EmailProviderConfig, m: OutgoingEmail, opts: { timeoutMs?: number; smtp?: () => Promise<SmtpTransport> } = {}): Promise<SendResult> {
  const ms = opts.timeoutMs || 15000
  if (!isEmail(m.to)) return { ok: false, error: 'invalid_recipient', permanent: true }
  try {
    switch (c.provider) {
      case 'sendgrid': {
        if (!c.sendgrid?.api_key) return { ok: false, error: 'not_configured', permanent: true }
        const r = await postJson('https://api.sendgrid.com/v3/mail/send',
          { Authorization: `Bearer ${c.sendgrid.api_key}`, 'Content-Type': 'application/json' }, JSON.stringify(sendgridBody(c, m)), ms)
        if (r.status >= 200 && r.status < 300) return { ok: true, providerMessageId: r.headers.get('x-message-id') }
        return { ok: false, error: `sendgrid_${r.status}`, permanent: permanentStatus(r.status) }
      }
      case 'mailgun': {
        const g = c.mailgun
        if (!g?.api_key || !g.domain) return { ok: false, error: 'not_configured', permanent: true }
        const host = g.region === 'eu' ? 'api.eu.mailgun.net' : 'api.mailgun.net'
        const auth = `Basic ${Buffer.from(`api:${g.api_key}`).toString('base64')}`
        const url = `https://${host}/v3/${encodeURIComponent(g.domain)}/messages`
        const r = m.attachments?.length
          ? await postBody(url, { Authorization: auth }, mailgunMultipart(c, m), 30000)
          : await postJson(url, { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, mailgunForm(c, m).toString(), ms)
        if (r.status >= 200 && r.status < 300) {
          let id: string | null = null
          try { id = String(JSON.parse(r.text)?.id || '').replace(/^<|>$/g, '') || null } catch { /* id is optional */ }
          return { ok: true, providerMessageId: id }
        }
        return { ok: false, error: `mailgun_${r.status}`, permanent: permanentStatus(r.status) }
      }
      case 'ses': {
        const s = c.ses
        if (!s?.access_key_id || !s.secret_access_key || !s.region) return { ok: false, error: 'not_configured', permanent: true }
        const host = `email.${s.region}.amazonaws.com`
        const path = '/v2/email/outbound-emails'
        const body = JSON.stringify(sesBody(c, m))
        const sig = sigV4({ method: 'POST', host, path, region: s.region, service: 'ses', body, accessKeyId: s.access_key_id, secretAccessKey: s.secret_access_key })
        const r = await postJson(`https://${host}${path}`, {
          'Content-Type': 'application/json', 'X-Amz-Date': sig.amzDate, Authorization: sig.authorization,
        }, body, ms)
        if (r.status >= 200 && r.status < 300) {
          let id: string | null = null
          try { id = JSON.parse(r.text)?.MessageId || null } catch { /* optional */ }
          return { ok: true, providerMessageId: id }
        }
        return { ok: false, error: `ses_${r.status}`, permanent: permanentStatus(r.status) }
      }
      case 'smtp': {
        const s = c.smtp
        if (!s?.host || !s.user || !s.pass) return { ok: false, error: 'not_configured', permanent: true }
        // The host is typed by the account: never let it reach our private network.
        try { await assertPublicUrl(`https://${s.host}`) } catch { return { ok: false, error: 'smtp_host_not_allowed', permanent: true } }
        const transport = opts.smtp ? await opts.smtp() : await openSmtp(s, ms, 0)
        const reply = m.replyTo || c.reply_to
        try {
          const info = await transport.sendMail({
            from: formatAddress(c.from_email, c.from_name),
            to: formatAddress(m.to, m.toName),
            subject: cleanHeader(m.subject),
            ...(m.text ? { text: m.text } : {}),
            ...(m.html ? { html: m.html } : {}),
            ...(reply ? { replyTo: reply } : {}),
            headers: Object.fromEntries(Object.entries(m.headers || {}).map(([k, v]) => [k, cleanHeader(v)])),
            ...(m.attachments?.length ? { attachments: m.attachments.map(a => ({ filename: attachmentName(a.filename), content: a.content, contentType: a.contentType })) } : {}),
          })
          return { ok: true, providerMessageId: String(info?.messageId || '').replace(/^<|>$/g, '') || null }
        } finally { if (!opts.smtp) transport.close() }
      }
    }
    return { ok: false, error: 'provider', permanent: true }
  } catch (e) {
    const msg = (e as { responseCode?: number; message?: string })
    const code = typeof msg.responseCode === 'number' ? msg.responseCode : 0
    // SMTP 55x = mailbox / policy rejection, 53x = login refused (do not retry); 4xx / network = retry later.
    const login = code === 530 || code === 534 || code === 535 || (e as { code?: string })?.code === 'EAUTH' && !(code >= 400 && code < 500)
    return { ok: false, error: (e as Error)?.name === 'AbortError' ? 'provider_timeout' : (msg.message || 'send_failed').slice(0, 200), permanent: login || (code >= 550 && code < 560) }
  }
}

/** Secrets inside a config (encrypted at rest by the caller with lib/secret-box). */
export const SECRET_PATHS = ['smtp.pass', 'sendgrid.api_key', 'mailgun.api_key', 'ses.secret_access_key'] as const

/** Copy of the config safe to send to the browser: secrets replaced by a "set" flag. */
export function redactConfig(c: EmailProviderConfig): Record<string, unknown> {
  const out = JSON.parse(JSON.stringify(c)) as Record<string, Record<string, unknown>>
  for (const p of SECRET_PATHS) {
    const [a, b] = p.split('.')
    if (out[a] && typeof out[a] === 'object' && out[a][b]) out[a][b] = '••••••••'
  }
  return out
}

// ── Secrets at rest ─────────────────────────────────────────────────────────
/**
 * Encrypt the secret fields of a config (lib/secret-box, AES-GCM with `aad`,
 * e.g. `channel_accounts:<id>`). A field left as the redacted placeholder keeps
 * the previously stored value (`previous`).
 */
export function sealConfig(c: EmailProviderConfig, aad: string, previous?: EmailProviderConfig | null): EmailProviderConfig {
  const out = JSON.parse(JSON.stringify(c)) as Record<string, Record<string, unknown>>
  const prev = (previous || {}) as unknown as Record<string, Record<string, unknown>>
  for (const p of SECRET_PATHS) {
    const [a, b] = p.split('.')
    if (!out[a] || typeof out[a] !== 'object') continue
    const v = out[a][b]
    if (v === '••••••••' || v === undefined || v === '') out[a][b] = prev[a]?.[b] ?? ''
    else if (typeof v === 'string' && !isEncrypted(v)) out[a][b] = encryptSecret(v, `${aad}:${p}`)
  }
  return out as unknown as EmailProviderConfig
}

/** Decrypted copy for sending (secrets that cannot be decrypted become ''). */
export function openConfig(c: EmailProviderConfig, aad: string): EmailProviderConfig {
  const out = JSON.parse(JSON.stringify(c)) as Record<string, Record<string, unknown>>
  for (const p of SECRET_PATHS) {
    const [a, b] = p.split('.')
    if (!out[a] || typeof out[a] !== 'object' || !out[a][b]) continue
    const v = out[a][b]
    out[a][b] = isEncrypted(v) ? (decryptSecret(v, `${aad}:${p}`) || '') : v
  }
  return out as unknown as EmailProviderConfig
}
