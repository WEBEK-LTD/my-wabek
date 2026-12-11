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
  | 'crm_task_reminder' | 'crm_task_assigned' | 'crm_mention'
  // field team challenges (lib/field-team/challenges.ts)
  | 'field_challenge_started' | 'field_challenge_lead' | 'field_challenge_ended' | 'field_reward_pending' | 'field_reward_approved' | 'field_reward_rejected'

type NotifType = 'info' | 'success' | 'warning' | 'error' | 'message' | 'campaign' | 'system'

export async function insertCodedNotification(p: {
  userId: string
  type: NotifType
  code: NotificationCode
  params?: Record<string, string | number>
  title: string
  body?: string | null
  link?: string | null
}): Promise<void> {
  const db = supabaseAdmin()
  const row = {
    user_id: p.userId,
    type: p.type,
    title: p.title,
    body: p.body ?? null,
    link: p.link ?? null,
    is_read: false,
  }
  try {
    const { error } = await db.from('notifications').insert({ ...row, code: p.code, params: p.params || {} })
    if (!error) return
    if (isMissingDbObject(error)) {
      warnMissingOnce('notifications.code', error)
      const { error: e2 } = await db.from('notifications').insert(row)
      if (e2) console.error('[notifications] insert failed:', e2.message)
      return
    }
    console.error('[notifications] insert failed:', error.message)
  } catch (e) {
    console.error('[notifications] insert error:', e)
  }
}
