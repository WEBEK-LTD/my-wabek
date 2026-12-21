// Expiry reminders for manual plans (activated by support, gifts, admin
// assignments: subscriptions rows with stripe_subscription_id NULL). Store and
// Stripe subscriptions renew on their own and are not reminded here.
//
// Sent by the daily cron (/api/cron/expire-plans): 7 days and 1 day before
// current_period_end, email template 'plan_expiry_reminder'. Each sent
// reminder is recorded on the row as '<kind>:<YYYY-MM-DD of the period end>'
// (expiry_reminders_sent, migration 392) — compare-and-set before sending, so
// two runs never email twice, and a renewal (new period end) re-arms both.
import type { SupabaseClient } from '@supabase/supabase-js'

type DB = SupabaseClient
const DAY = 86_400_000

export type ReminderKind = '7d' | '1d'

/** Which reminder is due now ('1d' wins when both are), or null. */
export function dueExpiryReminder(periodEnd: number, now: number, sent: string[]): ReminderKind | null {
  const left = periodEnd - now
  if (!(left > 0)) return null
  const tag = (k: ReminderKind) => `${k}:${new Date(periodEnd).toISOString().slice(0, 10)}`
  if (left <= 1.5 * DAY) return sent.includes(tag('1d')) ? null : '1d'
  if (left <= 7 * DAY) return sent.includes(tag('7d')) || sent.includes(tag('1d')) ? null : '7d'
  return null
}

export function reminderTag(kind: ReminderKind, periodEnd: number): string {
  return `${kind}:${new Date(periodEnd).toISOString().slice(0, 10)}`
}

export async function sendManualExpiryReminders(db: DB, now = Date.now()): Promise<{ checked: number; sent: number; errors: number; unavailable?: boolean }> {
  const out = { checked: 0, sent: 0, errors: 0 }
  const { data, error } = await db.from('subscriptions')
    .select('id, user_id, plan_id, current_period_end, expiry_reminders_sent, plans(name)')
    .is('stripe_subscription_id', null)
    .eq('status', 'active')
    .gt('current_period_end', new Date(now).toISOString())
    .lte('current_period_end', new Date(now + 7 * DAY).toISOString())
    .limit(500)
  if (error) {
    // Before migration 392 (no expiry_reminders_sent): no reminders, nothing breaks.
    console.warn('[manual-reminders] skipped:', error.message)
    return { ...out, unavailable: true }
  }
  const rows = (data || []) as unknown as { id: string; user_id: string; plan_id: string; current_period_end: string; expiry_reminders_sent: string[] | null; plans: { name?: string } | null }[]
  if (!rows.length) return out
  const { data: users } = await db.from('users').select('id, email, name, is_active, plan_id').in('id', rows.map(r => r.user_id))
  const byId = new Map((users || []).map((u: { id: string }) => [u.id, u as { id: string; email: string | null; name: string | null; is_active: boolean | null; plan_id: string | null }]))
  const { appBaseUrl } = await import('../email')
  const { getUserEmailLang, sendTemplatedEmail } = await import('../email-templates')

  for (const r of rows) {
    out.checked++
    try {
      const u = byId.get(r.user_id)
      // Only while the account still holds this plan.
      if (!u?.email || u.is_active === false || u.plan_id !== r.plan_id) continue
      const end = Date.parse(r.current_period_end)
      const sent = r.expiry_reminders_sent || []
      const kind = dueExpiryReminder(end, now, sent)
      if (!kind) continue
      const next = Array.from(new Set([...sent, reminderTag(kind, end)]))
      const { data: claimed } = await db.from('subscriptions').update({ expiry_reminders_sent: next })
        .eq('id', r.id).eq('expiry_reminders_sent', `{${sent.join(',')}}`).select('id')
      if (!claimed?.length) continue
      const lang = await getUserEmailLang(r.user_id)
      const daysLeft = Math.max(1, Math.ceil((end - now) / DAY))
      const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(end))
      if (await sendTemplatedEmail({
        to: u.email, key: 'plan_expiry_reminder', lang,
        vars: { name: u.name || '', plan: r.plans?.name || '', days_left: daysLeft, date, url: `${appBaseUrl()}/dashboard/billing` },
      })) out.sent++
    } catch (e) {
      out.errors++
      console.error(`[manual-reminders] ${r.user_id} failed:`, (e as Error)?.message)
    }
  }
  return out
}
