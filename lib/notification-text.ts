// Display text of a notification in the UI language (client-side).
//
// Rows with a known `code` (migration 043) are translated from their params.
// Older rows only have an English title/body: the two known system texts are
// recognised and translated too; anything else is shown as stored.
import { translate } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/notification-codes'

export interface NotificationLike {
  title?: string | null
  body?: string | null
  code?: string | null
  params?: Record<string, unknown> | null
}

export const CODES = [
  'login_verified', 'gift_redeemed', 'payment_failed', 'reseller_client_payment_failed', 'commerce_low_stock',
  'commerce_out_of_stock', 'commerce_order_new', 'commerce_order_paid', 'commerce_discount_approval', 'quote_accept_failed',
  'commerce_payment_extra', 'commerce_recurring_partial', 'commerce_recurring_missing', 'commerce_recurring_failed',
  'crm_task_reminder', 'crm_task_assigned', 'crm_mention', 'reports_weekly', 'reports_brief', 'reports_team_brief',
  'google_review_new', 'google_review_negative', 'ai_handoff', 'ai_review_pending', 'crm_no_reply',
  'crm_no_reply_escalated', 'crm_lead_assigned', 'crm_automation_notify', 'team_chat_mention', 'team_chat_dm',
  'delivery_assigned', 'delivery_failed', 'field_challenge_started', 'field_challenge_lead', 'field_challenge_ended',
  'field_reward_pending', 'field_reward_approved', 'field_reward_rejected', 'kiosk_message_failed', 'vv_voice_usage', 'vv_video_usage', 'vv_campaign_paused',
  'ticket_customer_reply', 'delivery_cancelled', 'delivery_changed', 'migration_request_new', 'support_access', 'cod_order_decide', 'cod_late_answer',
  'campaign_number_down', 'campaign_late', 'campaign_incomplete', 'campaign_interrupted', 'journeys_plan_paused', 'landing_leads_waiting',
  'connector_refused', 'wix_number_down', 'number_connected', 'number_disconnected', 'number_restored', 'number_not_active',
  'appointments_refund_due', 'appointments_payment_down', 'appointments_payment_orphan', 'events_refund_due', 'events_over_capacity',
  'reseller_earning_reversed', 'reseller_earning_restored', 'reseller_campaign_stopped', 'job_stalled', 'backup_stalled', 'backup_offsite_stalled', 'support_waiting', 'service_status_old',
  'campaign_done', 'message_new', 'webhook_paused', 'ticket_assigned', 'ticket_late_reply', 'ticket_late_solution',
  'contract_opened', 'contract_signed', 'contract_declined', 'account_deletion', 'reseller_approved', 'payout_sent', 'payout_declined'] as const
type Code = typeof CODES[number]

function legacy(n: NotificationLike): { code: Code; params: Record<string, string> } | null {
  const title = String(n.title || '')
  const body = String(n.body || '')
  if (title === 'New login verified') {
    const m = body.match(/^Login from (.*) \(([^()]*)\)$/)
    return { code: 'login_verified', params: { device: m?.[1] || '', ip: m?.[2] || '' } }
  }
  if (title === '🎁 Gift Code Redeemed!') {
    const m = body.match(/^(.*) plan activated for (\d+) days$/)
    if (m) return { code: 'gift_redeemed', params: { plan: m[1], days: m[2] } }
  }
  return null
}

/** The day something ends, in the reader's language ("31 January 2027"); an end at midnight is the end of the day before. */
export function endDay(iso: string, lang: string, timeZone?: string): string {
  const d = new Date(Date.parse(iso) - 1)
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { dateStyle: 'long', timeZone }).format(d)
}

export function notificationText(n: NotificationLike, lang: string): { title: string; body: string } {
  let code = (CODES as readonly string[]).includes(String(n.code || '')) ? (n.code as Code) : null
  let params: Record<string, unknown> = (n.params && typeof n.params === 'object') ? n.params : {}
  if (!code) {
    const l = legacy(n)
    if (l) { code = l.code; params = l.params }
  }
  if (!code) return { title: String(n.title || ''), body: String(n.body || '') }
  const vars: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) vars[k] = v === null || v === undefined ? '' : String(v)
  if (vars.ends_at) vars.ends = endDay(vars.ends_at, lang)
  return {
    title: translate(dict, lang, `${code}_title` as keyof typeof dict.en, vars),
    body: translate(dict, lang, `${code}_body` as keyof typeof dict.en, vars),
  }
}
