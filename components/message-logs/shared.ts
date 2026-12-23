// Shared types and small helpers of Dashboard → Logs (no server imports).
import type { Tone } from '@/components/ui'
import type { FailureReason } from '@/lib/message-logs/reasons'
import type { LogSource, StatusBucket } from '@/lib/message-logs/sources'
import { isHiddenNumber } from '@/lib/channels/types'
import { phoneText } from '@/lib/channels/phone-display'

export type LogsTab = 'api' | 'system' | 'webhooks' | 'email' | 'groups'

export interface LogRow {
  kind: 'message' | 'rejected'
  id: string
  created_at: string
  to: string | null
  contact: { id: string; name: string | null } | null
  channel: string
  instance_id: string | null
  source: LogSource
  content: string
  type: string | null
  status: StatusBucket
  raw_status: string
  reason: FailureReason | null
  error_code: string | null
  error_message: string | null
  campaign_id: string | null
  api_key_id: string | null
  endpoint: string | null
  http_status: number | null
}

export interface WebhookRow {
  id: string; created_at: string; event: string; status: 'delivered' | 'pending' | 'failed'; attempts: number
  last_status: number | null; last_error: string | null; delivered_at: string | null; next_attempt_at: string | null
  target: string | null; label: string | null
}

export interface LogSummary { total: number; success: number; pending: number; failed: number; rejected: number; success_rate: number | null }

export interface LogOptions {
  instances: { id: string; name: string; phone: string | null; deleted?: boolean }[]
  api_keys: { id: string; name: string }[]
  /** Plan flags of the Email / Groups & Channels tabs (absent when the plan could not be read). */
  features?: { email: boolean; groups: boolean; channels: boolean }
}

export interface LogsAnswer<R = LogRow> {
  locked?: boolean
  tab: LogsTab
  from: string
  to: string
  rows: R[]
  next: string | null
  summary?: LogSummary
  failures_ready?: boolean
  account_wide?: boolean
  options?: LogOptions
}

/** Whom a row was written to; what a refused request asked for is shown as it came. '' = no number (an Instagram, Telegram … customer). */
export const toText = (r: Pick<LogRow, 'to' | 'kind'>): string => (!r.to ? '' : r.kind === 'rejected' && !isHiddenNumber(r.to) ? r.to : phoneText(r.to))

/** Status badge key + tone of a row (read / delivered / sent / failed / rejected). */
export function statusView(r: Pick<LogRow, 'status' | 'raw_status' | 'kind'>): { key: 'st_read' | 'st_delivered' | 'st_sent' | 'st_failed' | 'st_rejected' | 'st_pending'; tone: Tone } {
  if (r.kind === 'rejected') return { key: 'st_rejected', tone: 'danger' }
  if (r.status === 'failed') return { key: 'st_failed', tone: 'danger' }
  if (r.raw_status === 'read' || r.raw_status === 'played') return { key: 'st_read', tone: 'success' }
  if (r.status === 'success') return { key: 'st_delivered', tone: 'success' }
  if (r.raw_status === 'sent') return { key: 'st_sent', tone: 'info' }
  return { key: 'st_pending', tone: 'warning' }
}

export const CHANNEL_KEYS = ['whatsapp', 'sms', 'email', 'messenger', 'instagram', 'telegram'] as const
