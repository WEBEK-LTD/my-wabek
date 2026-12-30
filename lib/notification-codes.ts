// Notifications stored with a translatable code (migration 043).
//
// `title` / `body` are still written in English (older clients, the mobile
// app and rows from before 043 read them); the dashboard shows the text for
// `code` + `params` in the reader's language instead
// (lib/notification-text.ts). Before 043 the code/params columns do not
// exist — the row is then inserted without them.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'

export type NotificationCode = 'login_verified' | 'gift_redeemed' | 'payment_failed' | 'reseller_client_payment_failed'
  | 'commerce_low_stock' | 'commerce_out_of_stock' | 'commerce_order_new' | 'commerce_order_paid' | 'commerce_discount_approval'
  | 'commerce_payment_extra' | 'commerce_recurring_partial' | 'commerce_recurring_missing' | 'commerce_recurring_failed'
  | 'quote_accept_failed'
  // a store, carrier, accounting or CRM connection whose keys were refused (lib/integrations/server.ts)
  | 'connector_refused'
  // orders arrive from Wix but the account's number is down (lib/wix-notify.ts)
  | 'wix_number_down'
  | 'crm_task_reminder' | 'crm_task_assigned' | 'crm_mention'
  | 'reports_weekly' | 'reports_brief' | 'reports_team_brief'
  | 'google_review_new' | 'google_review_negative'
  | 'ai_handoff' | 'ai_review_pending'
  | 'crm_no_reply' | 'crm_no_reply_escalated' | 'crm_lead_assigned' | 'crm_automation_notify' | 'team_chat_mention' | 'team_chat_dm'
  | 'delivery_assigned' | 'delivery_failed' | 'delivery_changed'
  // field team challenges (lib/field-team/challenges.ts)
  | 'field_challenge_started' | 'field_challenge_lead' | 'field_challenge_ended' | 'field_reward_pending' | 'field_reward_approved' | 'field_reward_rejected'
  // a message of a shop tablet that was not sent (lib/field-team/kiosk.ts)
  | 'kiosk_message_failed'
  | 'vv_voice_usage' | 'vv_video_usage' | 'vv_campaign_paused'
  // crm/gaps: customer reply on a portal ticket; delivery job cancelled with its order
  | 'ticket_customer_reply' | 'delivery_cancelled' | 'migration_request_new'
  // a customer's answer to a cash-on-delivery confirmation that only a person can settle (lib/crm-qw/cod.ts)
  | 'cod_order_decide' | 'cod_late_answer'
  // admin "Log in as user" (lib/impersonation/server.ts)
  | 'support_access'
  // a campaign the system paused (lib/campaign-hold.ts)
  | 'campaign_number_down' | 'campaign_late' | 'campaign_incomplete' | 'campaign_interrupted'
  // a background job without a good run for a while (lib/job-watch.ts)
  | 'job_stalled' | 'backup_stalled' | 'backup_offsite_stalled'
  // support tickets nobody answered for a day (lib/support-reminder.ts)
  | 'support_waiting'
  // the status page has shown a problem for a day or longer (lib/service-status-reminder.ts)
  | 'service_status_old'
  // customer journeys stopped because the plan no longer has them (lib/journeys/runtime.ts)
  | 'journeys_plan_paused'
  // landing page answers without room for another contact (lib/journeys/landing.ts)
  | 'landing_leads_waiting'
  // WhatsApp numbers (lib/notifications.ts)
  | 'number_connected' | 'number_disconnected' | 'number_restored' | 'number_not_active'
  // a client's refund or payment dispute (lib/reseller-reversal.ts)
  // money that arrived for a booking or ticket that is gone, or cannot arrive (lib/appointments)
  | 'appointments_refund_due' | 'appointments_payment_down' | 'appointments_payment_orphan' | 'events_refund_due' | 'events_over_capacity'
  // lib/notifications.ts, lib/crm-support, lib/outgoing-webhooks.ts, lib/account-deletion.ts, pages/api/admin/payouts.ts
  | 'campaign_done' | 'message_new' | 'webhook_paused' | 'ticket_assigned' | 'ticket_late_reply' | 'ticket_late_solution'
  | 'contract_opened' | 'contract_signed' | 'contract_declined' | 'account_deletion'
  | 'reseller_approved' | 'payout_sent' | 'payout_declined'
  | 'reseller_earning_reversed' | 'reseller_earning_restored' | 'reseller_campaign_stopped'

type NotifType = 'info' | 'success' | 'warning' | 'error' | 'message' | 'campaign' | 'system'

export async function insertCodedNotification(p: {
  /** One person, or several who get the same notice. */
  userId: string | string[]
  type: NotifType
  code: NotificationCode
  params?: Record<string, string | number>
  title: string
  body?: string | null
  link?: string | null
}): Promise<void> {
  const people = Array.isArray(p.userId) ? p.userId : [p.userId]
  if (!people.length) return
  const db = supabaseAdmin()
  const row = {
    type: p.type,
    title: p.title,
    body: p.body ?? null,
    link: p.link ?? null,
    is_read: false,
  }
  try {
    const { error } = await db.from('notifications').insert(people.map(id => ({ user_id: id, ...row, code: p.code, params: p.params || {} })))
    if (!error) return
    if (isMissingDbObject(error)) {
      warnMissingOnce('notifications.code', error)
      const { error: e2 } = await db.from('notifications').insert(people.map(id => ({ user_id: id, ...row })))
      if (e2) console.error('[notifications] insert failed:', e2.message)
      return
    }
    console.error('[notifications] insert failed:', error.message)
  } catch (e) {
    console.error('[notifications] insert error:', e)
  }
}
