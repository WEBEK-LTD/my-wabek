// Shared helpers for the campaigns, contact detail and integrations pages.
import { useAuthStore } from '@/lib/store'
import type { Tone } from '@/components/ui'
import { getStoredLang } from '@/lib/i18n'
import { localeFor, translate } from '@/lib/i18n-local'
import { apiCodeMessage } from '@/lib/api-error-text'
import { usePermissions } from '@/components/layout/usePermissions'
import { failureReason } from '@/lib/message-logs/reasons'
import common from '@/locales/dashboard/common-a'

/* ── Numbers ──────────────────────────────────────────────── */

const NF = new Intl.NumberFormat('en-US')
/** Locale-neutral fallback; in components prefer fmtNumber from useT(). */
export const fmtNum = (n: number | null | undefined) => NF.format(Number(n) || 0)
export const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0)

/* ── Language (for helpers called outside render) ─────────── */

const SUPPORTED_LANGS = ['en', 'ar', 'fr', 'tr']

/**
 * The current UI language, read imperatively (same priority as
 * useTranslation: profile language, then this device's choice). Used by the
 * message helpers below, which run in event handlers rather than in render.
 */
export function currentLang(): string {
  const u = useAuthStore.getState().user?.language
  if (u && SUPPORTED_LANGS.includes(u)) return u
  return getStoredLang()
}

export type CommonKey = keyof typeof common.en
type Vars = Record<string, string | number | null | undefined>
/** Translate a shared (common-a) key in the current language. */
export const tc = (key: CommonKey, vars?: Vars) => translate(common, currentLang(), key, vars)
const fmtN = (n: unknown) => {
  try { return new Intl.NumberFormat(localeFor(currentLang())).format(Number(n) || 0) } catch { return fmtNum(Number(n)) }
}

/* ── Team role ────────────────────────────────────────────── */

export type TeamArea = 'campaigns' | 'contacts' | 'integrations'

/**
 * The person's own level per section decides, not the role name: a member with
 * the Marketing preset is stored as an agent and may edit campaigns. Used to
 * hide write actions up front; the API enforces the same rule (lib/auth.ts
 * memberCan, 403 `member_forbidden`), which friendlyError() explains.
 */
export function useTeamRole() {
  const { me, can } = usePermissions()
  return { role: me?.member_role || null, canWrite: (area: TeamArea) => can(area, 'edit') }
}

/* ── API errors → the UI language ─────────────────────────── */

const KNOWN: Array<[RegExp, CommonKey | ((m: RegExpMatchArray) => string)]> = [
  [/^Instance not connected \(status: (.+)\)$/i, m => tc('err_instance_not_connected', { status: m[1] })],
  [/^Instance not found$/i, 'err_instance_not_found'],
  [/^Segment not found$/i, 'err_segment_not_found'],
  [/^Invalid scheduled_at/i, 'err_invalid_scheduled_at'],
  [/^Cannot start$/i, 'err_cannot_start'],
  [/already running or cannot be started/i, 'err_already_running'],
  [/^Pause campaign before deleting$/i, 'err_pause_before_delete'],
  [/^Cannot edit running campaign$/i, 'err_cannot_edit_running'],
  [/^Campaign not found$/i, 'err_campaign_not_found'],
  [/^Contact not found$/i, 'err_contact_not_found'],
  [/^Invalid data$/i, 'err_invalid_data'],
  [/^target_url must be a public https URL$/i, 'err_target_url_public'],
  [/^target_url and event required$/i, 'err_target_url_event_required'],
  [/^Webhook not found$/i, 'err_webhook_not_found'],
  [/^Timeout$/i, 'err_timeout'],
  [/^HTTP (\d{3})$/i, m => tc('err_http_status', { code: m[1] })],
  [/outside the 24-hour/i, 'err_outside_window'],
  [/^Failed to load/i, 'err_failed_to_load'],
  [/^(Something went wrong|Import failed)/i, 'err_unexpected'],
  [/^Recipient has opted out$/i, 'err_opted_out'],
  [/^Recipient is blocked$/i, 'err_blocked'],
  [/^Monthly message limit reached/i, 'err_month_limit'],
  [/^Invalid phone number$/i, 'err_invalid_phone'],
  [/^Campaign is still stopping/i, 'err_campaign_busy'],
  [/^Campaign is already being sent$/i, 'err_already_running'],
  [/^Cannot pause$/i, 'err_cannot_pause'],
  [/^Cannot cancel$/i, 'err_cannot_cancel'],
  [/^Failed to count recipients$/i, 'err_count_failed'],
  [/^outside_window$/i, 'err_outside_window'],
  [/^Send failed \(WhatsApp Web\)$/i, 'err_send_failed_web'],
  [/^Media URL not allowed$/i, 'err_media_not_allowed'],
  [/^Media send failed$/i, 'err_media_failed'],
  [/^Analytics is not available on your current plan$/i, 'err_feature_not_in_plan'],
  [/^Sending was cut off$|^WA Web server did not answer$/i, 'err_cut_off'],
]

/** Known server message → translated text; unknown messages are returned as-is. */
export function translateServerMessage(msg: string): string {
  for (const [re, out] of KNOWN) {
    const m = msg.match(re)
    if (m) return typeof out === 'string' ? tc(out) : out(m)
  }
  return msg
}

export interface ApiErrBody { error?: string; message?: string; detail?: string; code?: string; field?: string; upgrade_required?: boolean; limit?: number; placeholders?: string[] }

export function errorBody(e: unknown): ApiErrBody | undefined {
  return (e as { response?: { data?: ApiErrBody } })?.response?.data
}

export function errorStatus(e: unknown): number | undefined {
  return (e as { response?: { status?: number } })?.response?.status
}

export function isMemberForbidden(e: unknown) {
  return errorBody(e)?.code === 'member_forbidden'
}

/** Placeholder names as they are written in a text: {{date}}, {{link}}. */
export const placeholderList = (names: string[] | null | undefined) => (names || []).map(n => `{{${n}}}`).join(', ')

/** Translated message for a known API error `code`, or null. */
export function knownCodeMessage(d: ApiErrBody | undefined): string | null {
  if (!d?.code) return null
  switch (d.code) {
    case 'member_forbidden': return tc('err_member_forbidden')
    case 'instance_forbidden': return apiCodeMessage(d, currentLang())
    case 'plan_no_api': return tc('err_plan_no_api')
    case 'plan_limit': return typeof d.limit === 'number' && d.limit > 0 ? tc('err_plan_limit_n', { n: fmtN(d.limit) }) : tc('err_plan_limit')
    case 'outside_window': return tc('err_outside_window')
    case 'rate_limited': return tc('err_rate_limited')
    case 'opted_out': return tc('err_opted_out')
    case 'blocked': return tc('err_blocked')
    case 'no_instance': return tc('err_no_instance')
    case 'number_removed': return tc('err_number_removed')
    case 'campaign_busy': return tc('err_campaign_busy')
    case 'count_failed': return tc('err_count_failed')
    case 'audience_not_open': case 'too_many_hooks': case 'ai_daily_limit': return apiCodeMessage(d, currentLang())
    case 'plan_feature': return tc('err_feature_not_in_plan')
    case 'invalid_phone': return tc('err_invalid_phone')
    case 'audience_required': return tc('err_audience_required')
    case 'segment_not_found': return tc('err_segment_not_found')
    case 'segment_without_rules': return tc('err_segment_without_rules')
    case 'scheduled_in_past': return tc('err_scheduled_in_past')
    case 'open_placeholders': return tc('err_open_placeholders', { list: placeholderList(d.placeholders) })
    case 'gate_failed': return tc('err_gate_failed')
    default: return null
  }
}

/** Axios error → a clear message in the UI language (team role, plan gating, known API errors). */
export function friendlyError(e: unknown, fallback?: string): string {
  const fb = fallback ?? tc('err_unexpected')
  const d = errorBody(e)
  if (!d) return (e as Error)?.message === 'Network Error' ? tc('err_network') : fb
  const known = knownCodeMessage(d)
  if (known) return known
  if (d.upgrade_required) {
    const detail = d.detail || ''
    if (/not available on your current plan/i.test(detail)) return tc('err_campaigns_not_in_plan')
    const lim = detail.match(/limit \((\d+)\)/i)
    if (lim) return tc('err_campaign_limit', { n: lim[1] })
    return tc('err_plan_limit')
  }
  const msg = d.error || d.message
  return msg ? translateServerMessage(String(msg)) : fb
}

/* ── Campaign & message statuses ──────────────────────────── */

type Translator = (key: CommonKey, vars?: Vars) => string

const CAMPAIGN_STATUS: Record<string, { key: CommonKey; tone: Tone }> = {
  draft:     { key: 'cs_draft', tone: 'neutral' },
  scheduled: { key: 'cs_scheduled', tone: 'warning' },
  running:   { key: 'cs_running', tone: 'brand' },
  paused:    { key: 'cs_paused', tone: 'warning' },
  completed: { key: 'cs_completed', tone: 'success' },
  failed:    { key: 'cs_failed', tone: 'danger' },
  cancelled: { key: 'cs_cancelled', tone: 'neutral' },
  queued:    { key: 'cs_queued', tone: 'warning' },
}

/** Status label + tone; pass the `t` of useT(common). */
export const campaignStatus = (s: string | null | undefined, t: Translator) => {
  const st = CAMPAIGN_STATUS[s || '']
  return st ? { label: t(st.key), tone: st.tone } : { label: s || '—', tone: 'neutral' as Tone }
}

export interface CampaignLike {
  status: string
  scheduled_at?: string | null
  meta?: Record<string, any> | null
  total_contacts?: number | null
  sent_count?: number | null
  delivered_count?: number | null
  read_count?: number | null
  failed_count?: number | null
}

/**
 * Display status of a campaign row: a stopped campaign shows as Cancelled,
 * one waiting for another campaign on the same number as Queued.
 */
export function campaignDisplayStatus(c: CampaignLike): string {
  const meta = c.meta || {}
  if (c.status === 'failed' && meta.cancelled) return 'cancelled'
  if (c.status === 'scheduled' && meta.queued_reason) return 'queued'
  return c.status
}

/** Label + tone for a campaign row (see campaignDisplayStatus). */
export const campaignStatusOf = (c: CampaignLike, t: Translator) => campaignStatus(campaignDisplayStatus(c), t)

/**
 * Sending now, between batches, or queued behind another campaign of the
 * same number: the UI keeps polling and offers Pause.
 */
export function isCampaignActive(c: CampaignLike | null | undefined): boolean {
  if (!c) return false
  if (c.status === 'running') return true
  return c.status === 'scheduled' && (!!c.meta?.queued_reason || (!!c.scheduled_at && Date.parse(c.scheduled_at) <= Date.now()))
}

const HOLD_REASONS = ['instance_disconnected', 'sender_refused', 'late_start', 'error', 'audience_required', 'open_placeholders'] as const
const NUMBER_REASONS = ['disconnected', 'wa_web_unreachable', 'token_expired']

/**
 * Why a campaign that should be sending is not: paused by the system
 * (`hold_<meta.paused_reason>`), or its number / the sending is down right now
 * and the scheduler tries again every minute (meta.down_since). The keys are
 * texts of locales/dashboard/campaign-components.ts.
 */
export function campaignTrouble(c: CampaignLike): `hold_${typeof HOLD_REASONS[number]}` | 'wait_number' | 'wait_retry' | null {
  const meta = c.meta || {}
  if (c.status === 'paused') {
    const reason = HOLD_REASONS.find(r => r === meta.paused_reason)
    return reason ? `hold_${reason}` : null
  }
  if (!meta.down_since || !isCampaignActive(c)) return null
  return !meta.down_reason || NUMBER_REASONS.includes(meta.down_reason) ? 'wait_number' : 'wait_retry'
}

/**
 * Delivered count for rates and funnels — ONE rule everywhere (campaign
 * list, report, analytics, home): a read message was also delivered, so
 * delivered = max(delivered, read) (older rows counted them separately).
 */
export const deliveredCount = (c: { delivered_count?: number | null; read_count?: number | null }) =>
  Math.max(Number(c.delivered_count) || 0, Number(c.read_count) || 0)

/** Delivery rate in % of sent (failed messages are not "sent"). */
export const deliveryRate = (c: { sent_count?: number | null; delivered_count?: number | null; read_count?: number | null }) =>
  pct(deliveredCount(c), Number(c.sent_count) || 0)

/** Read rate in % of sent. */
export const readRate = (c: { sent_count?: number | null; read_count?: number | null }) =>
  pct(Number(c.read_count) || 0, Number(c.sent_count) || 0)

const MESSAGE_STATUS: Record<string, { key: CommonKey; tone: Tone }> = {
  sent:      { key: 'ms_sent', tone: 'brand' },
  delivered: { key: 'ms_delivered', tone: 'success' },
  read:      { key: 'ms_read', tone: 'success' },
  failed:    { key: 'ms_failed', tone: 'danger' },
  pending:   { key: 'ms_pending', tone: 'warning' },
  waiting:   { key: 'ms_pending', tone: 'warning' },
  received:  { key: 'ms_received', tone: 'neutral' },
}

/** Message status label + tone; pass the `t` of useT(common), and the failure code if known. */
export const messageStatus = (s: string | null | undefined, t: Translator, code?: unknown) => {
  if (s === 'failed' && failureReason(code) === 'not_confirmed') return { label: t('ms_not_confirmed'), tone: 'warning' as Tone }
  const st = MESSAGE_STATUS[s || '']
  return st ? { label: t(st.key), tone: st.tone } : { label: s || '—', tone: 'neutral' as Tone }
}

/** Series colours for the delivery bars (same in light and dark). */
export const DELIVERY_COLORS = {
  read: '#12B5BE',
  delivered: '#8BE07A',
  sent: '#7FD8D3',
  failed: '#F28B9B',
}

/** Why a started campaign waits or stops (`code` of the answer, lib/number-health/server/campaign-gate.ts). */
const WAIT_TEXT = { warmup_cap: 'start_warmup_cap', budget_cap: 'start_budget_cap', ab_wait: 'start_ab_wait', deferred: 'start_deferred' } as const
const fmtWhen = (iso: unknown) => {
  const d = new Date(String(iso || ''))
  if (Number.isNaN(d.getTime())) return '—'
  try { return d.toLocaleString(localeFor(currentLang()), { dateStyle: 'medium', timeStyle: 'short' }) } catch { return d.toLocaleString() }
}

/** Result of POST /api/campaigns/[id] {action:'start'} → toast text + tone. */
export function startResultMessage(data: any): { ok: boolean; text: string } {
  if (!data) return { ok: true, text: tc('start_started') }
  if (data.code === 'plan_limit' && data.status === 'paused') return { ok: false, text: tc('start_plan_limit', { offset: fmtN(data.offset), total: fmtN(data.total) }) }
  if (data.success === false) return { ok: false, text: friendlyError({ response: { data } }) }
  if (data.queued) return { ok: true, text: tc('start_queued') }
  if (data.code === 'waiting') return { ok: false, text: tc('start_waiting') }
  const wait = WAIT_TEXT[data.code as keyof typeof WAIT_TEXT]
  if (wait) return { ok: data.code !== 'budget_cap', text: tc(wait, { time: fmtWhen(data.resume_at) }) }
  if (data.message === 'No contacts found') return { ok: true, text: tc('start_no_contacts') }
  if (data.done) return { ok: true, text: data.failed ? tc('start_done_failed', { sent: fmtN(data.sent), failed: fmtN(data.failed) }) : tc('start_done', { sent: fmtN(data.sent) }) }
  if (data.status === 'paused') return { ok: true, text: tc('start_paused', { offset: fmtN(data.offset), total: fmtN(data.total) }) }
  if (data.status === 'failed') return { ok: true, text: tc('start_cancelled') }
  if (data.offset !== undefined) return { ok: true, text: tc('start_batch', { offset: fmtN(data.offset), total: fmtN(data.total) }) }
  return { ok: true, text: tc('start_started') }
}

/** Browser time zone and its UTC offset, e.g. { zone: 'Asia/Riyadh', offset: 'UTC+03:00' }. */
export function browserTimeZone(at: Date = new Date()): { zone: string; offset: string } {
  let zone = 'UTC'
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { /* old browsers */ }
  const mins = -at.getTimezoneOffset()
  const sign = mins >= 0 ? '+' : '-'
  const abs = Math.abs(mins)
  const offset = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  return { zone, offset }
}
