// Email marketing — pure helpers (node crypto only, no DB): signed tracking
// tokens, List-Unsubscribe headers, monthly cap math, provider event parsing
// (SendGrid / Mailgun / Amazon SES via SNS) and SNS signature strings.
import { createHmac, createVerify, timingSafeEqual } from 'crypto'
import { cleanAudienceLimit, type AudienceLimit } from '../governance/scope-logic'

// ── Signed tokens (unsubscribe / open / click) ───────────────────────────────
// `<base64url(json)>.<base64url(HMAC-SHA256(key, body))[0..16 bytes]>`

export interface TrackToken {
  /** recipient id (campaign sends) */
  r?: string
  /** single-send id (one email outside a campaign, e.g. a journey step; migration 335) */
  s?: string
  /** owner id + email (test sends, no recipient row) */
  u?: string
  e?: string
  /** link index into the campaign's link_urls (click tokens) */
  i?: number
}

const b64u = (b: Buffer) => b.toString('base64url')

export function signToken(payload: TrackToken, key: Buffer): string {
  const body = b64u(Buffer.from(JSON.stringify(payload), 'utf8'))
  const sig = createHmac('sha256', key).update(body).digest().subarray(0, 16)
  return `${body}.${b64u(sig)}`
}

export function verifyToken(token: unknown, key: Buffer): TrackToken | null {
  if (typeof token !== 'string' || token.length > 600) return null
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expected = createHmac('sha256', key).update(body).digest().subarray(0, 16)
  let got: Buffer
  try { got = Buffer.from(sig, 'base64url') } catch { return null }
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (!p || typeof p !== 'object') return null
    const out: TrackToken = {}
    if (typeof p.r === 'string' && /^[0-9a-f-]{36}$/i.test(p.r)) out.r = p.r
    if (typeof p.s === 'string' && /^[0-9a-f-]{36}$/i.test(p.s)) out.s = p.s
    if (typeof p.u === 'string' && /^[0-9a-f-]{36}$/i.test(p.u)) out.u = p.u
    if (typeof p.e === 'string' && p.e.length <= 254) out.e = p.e
    if (Number.isInteger(p.i) && p.i >= 0 && p.i < 200) out.i = p.i
    return out.r || out.s || (out.u && out.e) ? out : null
  } catch { return null }
}

/** Click target: only an index into the campaign's own frozen link list (never an arbitrary URL). */
export function clickTarget(linkUrls: string[] | null | undefined, index: number | undefined): string | null {
  if (!Array.isArray(linkUrls) || index === undefined || !Number.isInteger(index)) return null
  const u = linkUrls[index]
  if (typeof u !== 'string') return null
  try {
    const p = new URL(u)
    return p.protocol === 'http:' || p.protocol === 'https:' ? p.toString() : null
  } catch { return null }
}

// ── List-Unsubscribe (RFC 2369 + RFC 8058 one-click) ─────────────────────────

export function listUnsubscribeHeaders(oneClickUrl: string, mailto?: string | null): Record<string, string> {
  const parts = [`<${oneClickUrl}>`]
  if (mailto) parts.push(`<mailto:${mailto}?subject=unsubscribe>`)
  return { 'List-Unsubscribe': parts.join(', '), 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
}

// ── Monthly cap ──────────────────────────────────────────────────────────────

/** First instant of the calendar month (UTC) containing `d`. */
export function monthStart(d: Date = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}

/** Emails still allowed this month: -1 limit = unlimited (Infinity), 0 = none. */
export function remainingThisMonth(limit: number, usedThisMonth: number): number {
  if (limit < 0) return Infinity
  return Math.max(0, limit - Math.max(0, usedThisMonth))
}

/** Batch size for a run: never above the remaining allowance or the per-run cap. */
export function batchSize(remaining: number, perRun: number): number {
  return Math.max(0, Math.min(perRun, remaining === Infinity ? perRun : remaining))
}

// ── One email outside a campaign (CRM journeys) ─────────────────────────────

export type SingleSendBlock = 'account_suspended' | 'plan_feature' | 'not_configured' | 'invalid_email' | 'empty' | 'suppressed' | 'limit'

/**
 * Why one marketing email outside a campaign may not go out (null = send).
 * The same rules as campaigns: plan (allow_email_marketing), compliance
 * settings (provider, company, postal address), suppression list and the
 * monthly max_email_sends_month allowance.
 */
export function singleSendBlock(p: {
  planAllows: boolean; ready: boolean; email: string | null; subject: string; body: string
  suppressed: boolean; limit: number; usedThisMonth: number
}): SingleSendBlock | null {
  if (!p.planAllows) return 'plan_feature'
  if (!p.ready) return 'not_configured'
  if (!p.email) return 'invalid_email'
  if (!p.subject.trim() || !p.body.trim()) return 'empty'
  if (p.suppressed) return 'suppressed'
  if (remainingThisMonth(p.limit, p.usedThisMonth) < 1) return 'limit'
  return null
}

/** Delay before the next try after `attempts` failed tries: 5, 15, 60 min; null = give up. */
export const RETRY_MINUTES = [5, 15, 60]
export const MAX_ATTEMPTS = 3
export function nextRetry(attempts: number, now: Date = new Date()): Date | null {
  if (attempts < 1 || attempts >= MAX_ATTEMPTS) return null
  return new Date(now.getTime() + RETRY_MINUTES[attempts - 1] * 60000)
}

// ── Provider events → one shape ──────────────────────────────────────────────

export type EventKind = 'bounce' | 'complaint' | 'unsubscribe' | 'delivered' | 'deferred'
export interface ProviderEvent {
  kind: EventKind
  email: string
  /** permanent bounce → suppression; temporary bounces are only logged */
  permanent: boolean
  recipientId: string | null
  campaignId: string | null
  /** single send (email_mkt_single_sends) the provider echoed back (wabek_s), when known */
  singleSendId?: string | null
  providerMessageId: string | null
  detail: string | null
}

const lc = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')
const uuidOr = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null)
const cut = (v: unknown, n = 300) => (typeof v === 'string' && v ? v.slice(0, n) : null)

/** SendGrid Event Webhook body (JSON array). Open / click / processed events are ignored (own tracking). */
export function parseSendgridEvents(body: unknown): ProviderEvent[] {
  if (!Array.isArray(body)) return []
  const out: ProviderEvent[] = []
  for (const e of body.slice(0, 1000)) {
    if (!e || typeof e !== 'object') continue
    const ev = e as Record<string, unknown>
    const email = lc(ev.email)
    if (!email) continue
    const base = {
      email, recipientId: uuidOr(ev.wabek_r), campaignId: uuidOr(ev.wabek_c), singleSendId: uuidOr(ev.wabek_s),
      // sg_message_id = "<x-message-id>.filter…"
      providerMessageId: typeof ev.sg_message_id === 'string' ? ev.sg_message_id.split('.')[0] : null,
      detail: cut(ev.reason) || cut(ev.response) || null,
    }
    switch (ev.event) {
      // type "blocked" = temporary block by the receiving server; "bounce" = hard bounce
      case 'bounce': out.push({ ...base, kind: 'bounce', permanent: ev.type !== 'blocked' }); break
      case 'dropped': {
        const reason = lc(ev.reason)
        const permanent = /bounced address|invalid|spam reporting address|unsubscribed address/.test(reason)
        out.push({ ...base, kind: reason.includes('spam') ? 'complaint' : 'bounce', permanent }); break
      }
      case 'spamreport': out.push({ ...base, kind: 'complaint', permanent: true }); break
      case 'unsubscribe': case 'group_unsubscribe': out.push({ ...base, kind: 'unsubscribe', permanent: true }); break
      case 'delivered': out.push({ ...base, kind: 'delivered', permanent: false }); break
      case 'deferred': out.push({ ...base, kind: 'deferred', permanent: false }); break
    }
  }
  return out
}

/** Mailgun webhook signature: HMAC-SHA256(signing key, timestamp + token) hex. */
export function mailgunSignatureOk(sig: { timestamp?: unknown; token?: unknown; signature?: unknown } | null | undefined, signingKey: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!sig || !signingKey) return false
  const ts = String(sig.timestamp ?? ''), token = String(sig.token ?? ''), signature = String(sig.signature ?? '')
  if (!/^\d{9,11}$/.test(ts) || !token || !/^[0-9a-f]{64}$/i.test(signature)) return false
  if (Math.abs(nowSec - Number(ts)) > 15 * 60) return false // replay window
  const expected = createHmac('sha256', signingKey).update(ts + token).digest()
  const got = Buffer.from(signature, 'hex')
  return got.length === expected.length && timingSafeEqual(got, expected)
}

/** Mailgun webhook body: { signature, "event-data": {...} }. */
export function parseMailgunEvent(body: unknown): ProviderEvent | null {
  const ed = (body as Record<string, unknown> | null)?.['event-data'] as Record<string, unknown> | undefined
  if (!ed || typeof ed !== 'object') return null
  const email = lc(ed.recipient)
  if (!email) return null
  const vars = (ed['user-variables'] || {}) as Record<string, unknown>
  const headers = ((ed.message as Record<string, unknown> | undefined)?.headers || {}) as Record<string, unknown>
  const status = (ed['delivery-status'] || {}) as Record<string, unknown>
  const base = {
    email, recipientId: uuidOr(vars.wabek_r), campaignId: uuidOr(vars.wabek_c), singleSendId: uuidOr(vars.wabek_s),
    providerMessageId: typeof headers['message-id'] === 'string' ? String(headers['message-id']).replace(/^<|>$/g, '') : null,
    detail: cut(status.description) || cut(status.message) || cut(ed.reason) || null,
  }
  switch (ed.event) {
    case 'failed': return { ...base, kind: 'bounce', permanent: ed.severity === 'permanent' }
    case 'complained': return { ...base, kind: 'complaint', permanent: true }
    case 'unsubscribed': return { ...base, kind: 'unsubscribe', permanent: true }
    case 'delivered': return { ...base, kind: 'delivered', permanent: false }
  }
  return null
}

/**
 * Amazon SES notification (the `Message` of an SNS Notification, already
 * JSON-parsed). Supports identity notifications (`notificationType`) and
 * configuration-set event publishing (`eventType`).
 */
export function parseSesNotification(msg: unknown): ProviderEvent[] {
  if (!msg || typeof msg !== 'object') return []
  const m = msg as Record<string, unknown>
  const type = String(m.notificationType || m.eventType || '')
  const mail = (m.mail || {}) as Record<string, unknown>
  const tags = (mail.tags || {}) as Record<string, unknown>
  const tag = (k: string) => (Array.isArray(tags[k]) ? (tags[k] as unknown[])[0] : undefined)
  const base = { recipientId: uuidOr(tag('wabek_r')), campaignId: uuidOr(tag('wabek_c')), singleSendId: uuidOr(tag('wabek_s')), providerMessageId: typeof mail.messageId === 'string' ? mail.messageId : null }
  const out: ProviderEvent[] = []
  if (type === 'Bounce') {
    const b = (m.bounce || {}) as Record<string, unknown>
    const permanent = b.bounceType === 'Permanent'
    for (const r of (Array.isArray(b.bouncedRecipients) ? b.bouncedRecipients : []) as Record<string, unknown>[]) {
      const email = lc(r?.emailAddress)
      if (email) out.push({ ...base, kind: 'bounce', email, permanent, detail: cut(r.diagnosticCode) || cut(b.bounceSubType) })
    }
  } else if (type === 'Complaint') {
    const c = (m.complaint || {}) as Record<string, unknown>
    for (const r of (Array.isArray(c.complainedRecipients) ? c.complainedRecipients : []) as Record<string, unknown>[]) {
      const email = lc(r?.emailAddress)
      if (email) out.push({ ...base, kind: 'complaint', email, permanent: true, detail: cut(c.complaintFeedbackType) })
    }
  } else if (type === 'Delivery') {
    const d = (m.delivery || {}) as Record<string, unknown>
    for (const r of (Array.isArray(d.recipients) ? d.recipients : []) as unknown[]) {
      const email = lc(r)
      if (email) out.push({ ...base, kind: 'delivered', email, permanent: false, detail: null })
    }
  }
  return out
}

// ── Amazon SNS message signatures ────────────────────────────────────────────
// https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html

export interface SnsMessage {
  Type: string; MessageId: string; TopicArn: string; Message: string; Timestamp: string
  Signature: string; SignatureVersion: string; SigningCertURL: string
  Subject?: string; Token?: string; SubscribeURL?: string
}

/** The canonical string SNS signs (key\nvalue\n pairs in a fixed order, absent keys skipped). */
export function snsStringToSign(m: SnsMessage): string | null {
  const keys = m.Type === 'Notification'
    ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
    : m.Type === 'SubscriptionConfirmation' || m.Type === 'UnsubscribeConfirmation'
      ? ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type']
      : null
  if (!keys) return null
  let s = ''
  for (const k of keys) {
    const v = (m as unknown as Record<string, unknown>)[k]
    if (v === undefined || v === null) {
      if (k === 'Subject') continue
      return null
    }
    s += `${k}\n${String(v)}\n`
  }
  return s
}

/** The signing certificate must be an https URL on sns.<region>.amazonaws.com (or .com.cn). */
export function snsCertUrlOk(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname) && u.pathname.endsWith('.pem')
  } catch { return false }
}

/** SubscribeURL must also point at SNS itself (never an arbitrary host). */
export function snsSubscribeUrlOk(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname)
  } catch { return false }
}

/** Verify the RSA signature (SignatureVersion 1 = SHA1, 2 = SHA256) with the certificate PEM. */
export function snsSignatureOk(m: SnsMessage, certPem: string): boolean {
  const s = snsStringToSign(m)
  if (!s || !m.Signature) return false
  const algo = m.SignatureVersion === '2' ? 'RSA-SHA256' : m.SignatureVersion === '1' ? 'RSA-SHA1' : null
  if (!algo) return false
  try {
    const v = createVerify(algo)
    v.update(s, 'utf8')
    return v.verify(certPem, m.Signature, 'base64')
  } catch { return false }
}

// ── Audience spec ────────────────────────────────────────────────────────────

export const AUDIENCE_TYPES = ['all', 'segment', 'tags', 'lifecycle', 'rfm'] as const
export type AudienceType = (typeof AUDIENCE_TYPES)[number]
export interface AudienceSpec {
  type: AudienceType
  segment_id?: string
  tags?: string[]
  tag_operator?: 'any' | 'all'
  stages?: string[]
  rfm?: string[]
  limit?: AudienceLimit
}

export function cleanAudience(raw: unknown, allowedStages: readonly string[], allowedRfm: readonly string[]): AudienceSpec {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const type = (AUDIENCE_TYPES as readonly string[]).includes(String(r.type)) ? r.type as AudienceType : 'all'
  const list = (v: unknown, max: number) => (Array.isArray(v) ? Array.from(new Set(v.filter(x => typeof x === 'string' && x.trim()).map(x => String(x).trim().slice(0, 100)))).slice(0, max) : [])
  const limit = cleanAudienceLimit(r.limit)
  const kept = limit ? { limit } : {}
  switch (type) {
    case 'segment': return { type, segment_id: uuidOr(r.segment_id) || undefined, ...kept }
    case 'tags': return { type, tags: list(r.tags, 20), tag_operator: r.tag_operator === 'all' ? 'all' : 'any', ...kept }
    case 'lifecycle': return { type, stages: list(r.stages, 10).filter(s => allowedStages.includes(s)), ...kept }
    case 'rfm': return { type, rfm: list(r.rfm, 10).filter(s => allowedRfm.includes(s)), ...kept }
    default: return { type: 'all', ...kept }
  }
}

/** Whether a spec can produce recipients (a segment / tags / stages / buckets chosen). */
export function audienceComplete(a: AudienceSpec): boolean {
  switch (a.type) {
    case 'segment': return !!a.segment_id
    case 'tags': return !!a.tags?.length
    case 'lifecycle': return !!a.stages?.length
    case 'rfm': return !!a.rfm?.length
    default: return true
  }
}

// ── Why a campaign stopped, how long it takes ───────────────────────────────

/** The provider refuses the account itself: every further email would fail too. */
export const REFUSED = new Set(['provider_auth', 'smtp_auth', 'not_configured', 'domain_not_verified'])
/** Nobody's address is at fault: the same emails go out later. */
export const WAIT = new Set(['provider_rate_limit', 'provider_quota', 'provider_unreachable', 'provider_unavailable'])
/** Reasons after which the owner can put something right and go on. */
export const RESUMABLE = new Set([...Array.from(REFUSED), ...Array.from(WAIT), 'plan_feature', 'account_suspended', 'start_failed'])

/** Minutes for `n` emails: a mailbox (SMTP) takes about 100 a minute, a sending service about 400. */
export const sendingMinutes = (provider: string | null | undefined, n: number) => Math.max(1, Math.ceil(n / (provider === 'smtp' ? 100 : 400)))
