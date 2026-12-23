// Email marketing (dashboard): shared types, status tones, error text and the
// plan / load error state.
import UpgradeWall from '@/components/UpgradeWall'
import { translate } from '@/lib/i18n-local'
import channelCopy from '@/locales/dashboard/channels/channels'
import logCopy from '@/locales/dashboard/message-logs/channels'
import { emailErrorCode, emailFailureReason } from '@/lib/message-logs/reasons'
import { LoadError } from '@/components/analytics/LoadError'
import type { Tone } from '@/components/ui'
import type { Block } from '@/lib/email-marketing/blocks'
import type { AudienceSpec } from '@/lib/email-marketing/core'

export type CampaignStatus = 'draft' | 'scheduled' | 'sending' | 'paused_limit' | 'sent' | 'cancelled' | 'failed'
export type Lang = 'en' | 'ar' | 'fr' | 'tr'
export const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']

export interface Stats { total: number; queued: number; sent: number; failed: number; bounced: number; complained: number; unsubscribed: number; opened: number; clicked: number }

export interface CampaignListItem {
  id: string; name: string; subject: string; status: CampaignStatus; scheduled_at: string | null; started_at: string | null
  completed_at: string | null; total: number; last_error: string | null; language: Lang; created_at: string; updated_at: string; stats: Stats
}

export interface Campaign {
  id: string; name: string; subject: string; preheader: string | null; from_name: string | null; language: Lang
  blocks: Block[]; audience: AudienceSpec; status: CampaignStatus; scheduled_at: string | null; started_at: string | null
  completed_at: string | null; link_urls: string[]; total: number; last_error: string | null; created_at: string; updated_at: string
}

export interface CampaignsResponse {
  campaigns: CampaignListItem[]
  total: number
  page: number
  has_more: boolean
  /** over all campaigns */
  totals: { sent: number; opened: number; clicked: number }
  usage: { sent_this_month: number; limit: number }
  ready: boolean
  provider_set: boolean
  suppressed: number
}

export const STATUS_TONE: Record<CampaignStatus, Tone> = {
  draft: 'neutral', scheduled: 'info', sending: 'violet', paused_limit: 'warning', sent: 'success', cancelled: 'neutral', failed: 'danger',
}

export const RECIPIENT_TONE: Record<string, Tone> = {
  queued: 'neutral', sending: 'violet', sent: 'info', failed: 'danger', bounced: 'danger', complained: 'danger', unsubscribed: 'warning', skipped: 'neutral',
}

export const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 1000) / 10 : 0)

type ErrBody = { code?: string; error?: string; field?: string } | undefined
export const errBody = (e: unknown): ErrBody => (e as { response?: { data?: ErrBody } })?.response?.data
export const errStatus = (e: unknown): number | undefined => (e as { response?: { status?: number } })?.response?.status
export const isPlanError = (e: unknown) => errStatus(e) === 403 && errBody(e)?.code === 'plan_feature'

/** Translated message for a known API error code (dictionary key `err_<code>`), else the generic one. */
export function errText<K extends string>(e: unknown, t: (k: K, v?: Record<string, string>) => string, has: (k: string) => boolean): string {
  const b = errBody(e)
  // Which field of the provider form, and what belongs there (the texts of the email channel's form).
  if (b?.code === 'invalid_config' && `err_invalid_${b.field}` in channelCopy.en) return translate(channelCopy, document.documentElement.lang, `err_invalid_${b.field}` as 'err_invalid_smtp_host')
  const key = b?.code ? `err_${b.code}` : ''
  if (key && has(key)) return t(key as K, { field: b?.field || '', error: b?.error || '' })
  return t('err_generic' as K)
}

/** Why an email was not sent, in words; what the provider itself wrote when nothing more is known. */
export function emailErrorText(error: string, lang: string): string {
  const reason = emailFailureReason(emailErrorCode(error), error)
  return reason === 'email_unknown' ? error : translate(logCopy, lang, `r_${reason}` as 'r_email_smtp_auth')
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** A form after its data came back from the server: what was not touched since `from` takes the value of `to`, what was typed meanwhile stays. */
export function rebase<T extends object>(cur: T, from: T, to: T): T {
  return Object.fromEntries((Object.keys(to) as (keyof T)[]).map(k => [k, same(cur[k], from[k]) ? to[k] : cur[k]])) as unknown as T
}

/** Upgrade wall for a plan error, a retryable error otherwise. */
export function EmailLoadState({ error, onRetry, notMigrated }: { error: unknown; onRetry: () => void; notMigrated: string }) {
  if (isPlanError(error)) return <UpgradeWall feature="allow_email_marketing" requiredPlan="Pro" />
  return <LoadError onRetry={onRetry} description={errBody(error)?.code === 'not_migrated' ? notMigrated : undefined} />
}

/** Local date-time value for <input type="datetime-local"> from an ISO string. */
export function toLocalInput(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3600000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
