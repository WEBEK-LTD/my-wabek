// Message logs — Email and Groups & Channels tabs (pure, no imports with side
// effects; shared by the API, the dashboard, the mobile copy and unit tests).
//
// Rows come from the views of migration 389 (message_log_email,
// message_log_groups), which read the native send tables:
//   email   email_mkt_recipients, email_mkt_single_sends, email_mkt_campaigns
//   groups  wa_group_messages (outbound), wa_newsletter_posts
import { emailFailureReason, groupFailureReason, type EmailReason, type GroupReason } from './reasons'
import type { StatusBucket } from './sources'

// ── Email ────────────────────────────────────────────────────────────────────
export const EMAIL_STATUSES = ['queued', 'sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained', 'unsubscribed', 'failed'] as const
export type EmailStatus = (typeof EMAIL_STATUSES)[number]
export const isEmailStatus = (v: unknown): v is EmailStatus => typeof v === 'string' && (EMAIL_STATUSES as readonly string[]).includes(v)

/**
 * Buckets of the summary cards and the success rate. An email accepted by the
 * provider counts as a success unless it bounced: SMTP accounts never report
 * "delivered", so "sent" cannot wait for a receipt like WhatsApp does.
 * Complaints and unsubscribes reached the inbox (success), but are shown apart.
 */
export const EMAIL_BUCKETS: Record<StatusBucket, readonly EmailStatus[]> = {
  success: ['sent', 'delivered', 'opened', 'clicked', 'unsubscribed', 'complained'],
  pending: ['queued'],
  failed: ['failed', 'bounced'],
}
export const emailBucket = (s: EmailStatus): StatusBucket =>
  (EMAIL_BUCKETS.failed.includes(s) ? 'failed' : EMAIL_BUCKETS.pending.includes(s) ? 'pending' : 'success')

/** Statuses that carry a failure reason. Complaints / unsubscribes carry their own "reason" too. */
export const EMAIL_REASON_STATUSES: readonly EmailStatus[] = ['failed', 'bounced', 'complained', 'unsubscribed']

export const EMAIL_ORIGINS = ['campaign', 'api', 'journey', 'other'] as const
export type EmailOrigin = (typeof EMAIL_ORIGINS)[number]

export type EmailKind = 'email_recipient' | 'email_single' | 'email_campaign'

export interface EmailLogRow {
  kind: EmailKind
  id: string
  created_at: string
  to: string | null
  name: string | null
  contact_id: string | null
  origin: EmailOrigin
  campaign_id: string | null
  campaign_name: string | null
  subject: string | null
  status: EmailStatus
  bucket: StatusBucket
  reason: EmailReason | null
  error_code: string | null
  error_message: string | null
  sent_at: string | null
  delivered_at: string | null
  opened_at: string | null
  clicked_at: string | null
  bounced_at: string | null
  complained_at: string | null
  unsubscribed_at: string | null
  open_count: number
  click_count: number
  api_key_id: string | null
}

export interface EmailViewRow {
  id: string; created_at: string; kind: string; origin: string; campaign_id: string | null; campaign_name: string | null
  subject: string | null; email: string | null; name: string | null; contact_id: string | null; api_key_id: string | null
  status: string; raw_status?: string | null; error_code: string | null; error: string | null
  sent_at: string | null; delivered_at: string | null; opened_at: string | null; clicked_at: string | null
  bounced_at: string | null; complained_at: string | null; unsubscribed_at: string | null
  open_count: number | null; click_count: number | null
}

/** One row of message_log_email → the API row (reason in plain words for failures). */
export function emailViewToRow(v: EmailViewRow): EmailLogRow {
  const status: EmailStatus = isEmailStatus(v.status) ? v.status : 'sent'
  const withReason = EMAIL_REASON_STATUSES.includes(status)
  const kind: EmailKind = v.kind === 'email_single' || v.kind === 'email_campaign' ? v.kind : 'email_recipient'
  return {
    kind, id: v.id, created_at: v.created_at,
    to: v.email || null, name: v.name || null, contact_id: v.contact_id,
    origin: (EMAIL_ORIGINS as readonly string[]).includes(v.origin) ? (v.origin as EmailOrigin) : 'other',
    campaign_id: v.campaign_id, campaign_name: v.campaign_name, subject: v.subject,
    status, bucket: emailBucket(status),
    reason: withReason
      ? status === 'unsubscribed' && !v.error_code ? 'email_unsubscribed'
        : status === 'complained' && !v.error_code ? 'email_complained'
          : emailFailureReason(v.error_code, v.error)
      : null,
    error_code: withReason ? v.error_code : null,
    error_message: withReason ? v.error : null,
    sent_at: v.sent_at, delivered_at: v.delivered_at, opened_at: v.opened_at, clicked_at: v.clicked_at,
    bounced_at: v.bounced_at, complained_at: v.complained_at, unsubscribed_at: v.unsubscribed_at,
    open_count: Number(v.open_count) || 0, click_count: Number(v.click_count) || 0,
    api_key_id: v.api_key_id,
  }
}

// ── Groups & Channels ───────────────────────────────────────────────────────
export const GROUP_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const
export type GroupStatus = (typeof GROUP_STATUSES)[number]
export const isGroupStatus = (v: unknown): v is GroupStatus => typeof v === 'string' && (GROUP_STATUSES as readonly string[]).includes(v)
/** Group sends get no per-member receipts: "sent" (accepted by WhatsApp) is a success. */
export const GROUP_BUCKETS: Record<StatusBucket, readonly GroupStatus[]> = {
  success: ['sent', 'delivered', 'read'],
  pending: ['pending'],
  failed: ['failed'],
}
export const groupBucket = (s: GroupStatus): StatusBucket =>
  (s === 'failed' ? 'failed' : s === 'pending' ? 'pending' : 'success')

export const TARGET_TYPES = ['group', 'channel'] as const
export type TargetType = (typeof TARGET_TYPES)[number]
export type GroupKind = 'group_message' | 'channel_post'

export interface GroupLogRow {
  kind: GroupKind
  id: string
  created_at: string
  target_type: TargetType
  target_id: string | null
  target_name: string | null
  target_jid: string | null
  instance_id: string | null
  content: string
  media_type: string | null
  media_filename: string | null
  status: GroupStatus
  bucket: StatusBucket
  reason: GroupReason | null
  error_code: string | null
  error_message: string | null
  send_id: string | null
  sent_by: string | null
}

export interface GroupViewRow {
  id: string; created_at: string; kind: string; target_type: string; target_id: string | null; target_name: string | null
  target_jid: string | null; instance_id: string | null; content: string | null; media_type: string | null
  media_filename: string | null; status: string; error_code: string | null; error: string | null
  send_id: string | null; sent_by: string | null
}

const clip = (s: unknown, n: number) => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

export function groupViewToRow(v: GroupViewRow): GroupLogRow {
  const status: GroupStatus = isGroupStatus(v.status) ? v.status : 'sent'
  const failed = status === 'failed'
  return {
    kind: v.kind === 'channel_post' ? 'channel_post' : 'group_message',
    id: v.id, created_at: v.created_at,
    target_type: v.target_type === 'channel' ? 'channel' : 'group',
    target_id: v.target_id, target_name: v.target_name, target_jid: v.target_jid, instance_id: v.instance_id,
    content: clip(v.content, 140) || (v.media_type ? `[${v.media_type}]` : ''),
    media_type: v.media_type, media_filename: v.media_filename,
    status, bucket: groupBucket(status),
    reason: failed ? groupFailureReason(v.error_code, v.error) : null,
    error_code: failed ? v.error_code : null,
    error_message: failed ? v.error : null,
    send_id: v.send_id, sent_by: v.sent_by,
  }
}

// ── Filters ─────────────────────────────────────────────────────────────────
/**
 * The view statuses a ?status= value selects on the Email / Groups tab: a
 * bucket (success | pending | failed) or one exact status. null = all.
 */
export function channelStatuses(tab: 'email' | 'groups', status: unknown): string[] | null {
  if (typeof status !== 'string' || !status) return null
  if (tab === 'email') {
    if (status in EMAIL_BUCKETS) return [...EMAIL_BUCKETS[status as StatusBucket]]
    return isEmailStatus(status) ? [status] : null
  }
  if (status in GROUP_BUCKETS) return [...GROUP_BUCKETS[status as StatusBucket]]
  return isGroupStatus(status) ? [status] : null
}

/**
 * Free-text search (email address, subject, group / Channel name, content)
 * made safe for a PostgREST or=() filter: letters, digits and @ . _ + - space
 * only; 2–80 characters, else null.
 */
export function searchText(q: unknown): string | null {
  const s = String(q ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}@._+\- ]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return s.length >= 2 ? s : null
}

/** ?campaign= of the Email tab: a campaign id, or one of the single-send origins. */
export function emailCampaignFilter(v: unknown): { campaignId: string } | { origin: Exclude<EmailOrigin, 'campaign'> } | null {
  if (typeof v !== 'string') return null
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return { campaignId: v.toLowerCase() }
  if (v === 'api' || v === 'journey' || v === 'other') return { origin: v }
  return null
}
