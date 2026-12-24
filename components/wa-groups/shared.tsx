// WhatsApp groups & Channels (#109) — shared types and helpers of the dashboard page.
import { apiError } from '@/components/analytics/format'
import messages from '@/locales/dashboard/channels/groups'

export interface WaInstance { id: string; phone_number: string | null; display_name: string | null; status: string }
export interface Group {
  id: string; instance_id: string; jid: string; subject: string | null; description: string | null; size: number
  is_admin: boolean; announce: boolean; inbox_enabled: boolean; unread: number
  last_message_at: string | null; last_message_preview: string | null; synced_at: string | null; left_at: string | null
}
export interface Overview {
  instances: WaInstance[]; instance_id: string | null; server_configured: boolean
  features: { groups: boolean; channels: boolean }
  groups: Group[]; stats: { groups: number; unread: number; used_today: number; daily_cap: number }
}
export interface GroupMessage {
  id: string; direction: 'inbound' | 'outbound'; sender_phone: string | null; sender_name: string | null; type: string
  content: string; media_url: string | null; media_mime_type: string | null; media_filename: string | null; status: string; created_at: string
}
export interface SendJob {
  id: string; text: string; media_url: string | null; media_type: string | null; group_ids: string[]; results: { group_id: string; ok: boolean; error?: string }[] | null
  status: 'queued' | 'sending' | 'done' | 'failed' | 'cancelled'; total: number; sent_count: number; failed_count: number
  next_at: string; error: string | null; finished_at: string | null; created_at: string
}
export interface ChannelPost { id: string; newsletter_id: string; text: string; media_url: string | null; status: 'sent' | 'failed'; error: string | null; created_at: string }
export interface Channel {
  id: string; instance_id: string; jid: string; name: string | null; description: string | null; invite: string | null
  subscribers: number | null; role: string | null; last_posted_at: string | null; posts: ChannelPost[]
}

type Body = { code?: string; error?: string } | undefined
const body = (e: unknown): Body => (e as { response?: { data?: Body } })?.response?.data

export function isPlanError(e: unknown): boolean {
  return (e as { response?: { status?: number } })?.response?.status === 403 && body(e)?.code === 'plan_feature'
}

const CODES = [
  'wa_server_missing', 'not_connected', 'session_missing', 'wa_server_outdated', 'wa_server_error', 'daily_cap', 'admins_only',
  'not_in_group', 'consent_required', 'channel_not_found', 'invalid_channel', 'not_channel_admin', 'no_usable_groups', 'send_failed',
  'rejected', 'group_not_found', 'plan_feature', 'number_removed',
] as const

/** Translated text for a code of /api/wa-groups, '' for an unknown one. */
export function codeText(code: string | null | undefined): string {
  if (!code || !(CODES as readonly string[]).includes(code)) return ''
  const lang = typeof document !== 'undefined' ? document.documentElement.lang : 'en'
  const key = `err_${code}` as keyof typeof messages.en
  const dict = (messages as unknown as Record<string, Partial<Record<string, string>>>)[lang] || messages.en
  return dict[key] || messages.en[key]
}

/** Translated text for an /api/wa-groups error (falls back to the shared API error text). */
export const groupsError = (e: unknown, fallback?: string): string => codeText(body(e)?.code) || apiError(e, fallback)

/** Why a send, or a part of it, did not reach its groups; '' when the reason has no text. */
export const sendProblem = (s: SendJob): string => codeText(s.error) || codeText((s.results || []).find(r => !r.ok)?.error)

export const groupName = (g: Pick<Group, 'subject' | 'jid'>) => g.subject || g.jid.split('@')[0]
