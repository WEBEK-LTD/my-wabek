// CRM scheduling — every-minute jobs (netlify/functions/appointments-runner.mts
// → POST /api/appointments/cron). Each step is bounded and independent.
//
//   1. unpaid deposit holds / paid-ticket holds past their expiry: re-check the
//      payment once, then release the slot (and offer it to the waitlist)
//   2. reminders (settings.reminder_offsets_min, default 24 h and 2 h before)
//   3. waitlist offers nobody answered → next person
//   4. Google Calendar pull (every 10 minutes)
//   5. expired WhatsApp conversation state
import { dueReminders } from './core'
import { refreshPayment } from './payments'
import { pullFromGoogle, googleConfig, googleErrorText } from './google'
import { expireOffers } from './waitlist'
import {
  cancelAppointment, loadSettings, markPaymentPaid, notifyCustomer, planAccess,
  type AppointmentRow, type DB, type Settings,
} from './server'

const BATCH = 100

export async function runSchedulingJobs(db: DB, now = Date.now()): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const settingsCache = new Map<string, Settings>()
  const settingsOf = async (userId: string) => {
    let s = settingsCache.get(userId)
    if (!s) { s = await loadSettings(db, userId); settingsCache.set(userId, s) }
    return s
  }
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn() } catch (e) { out[name] = { error: (e as Error)?.message }; console.error(`[appointments cron] ${name}:`, (e as Error)?.message) }
  }

  await step('holds', async () => {
    const { data, error } = await db.from('appointments').select('*').eq('status', 'pending_payment').lt('hold_expires_at', new Date(now).toISOString()).limit(BATCH)
    if (error) throw error
    let paid = 0, released = 0
    for (const a of (data || []) as AppointmentRow[]) {
      const s = await settingsOf(a.user_id)
      if (a.payment_id) {
        const { data: pay } = await db.from('appointment_payments').select('id, user_id, external_id, status').eq('id', a.payment_id).maybeSingle()
        if (pay && (await refreshPayment(db, s, pay as never)) === 'paid') { await markPaymentPaid(db, a.payment_id); paid++; continue }
      }
      await cancelAppointment(db, s, a, { by: 'system', reason: 'deposit_unpaid', kind: 'hold_expired' })
      released++
    }
    const { data: regs } = await db.from('event_registrations').select('id, user_id, payment_id').eq('status', 'pending_payment').lt('hold_expires_at', new Date(now).toISOString()).limit(BATCH)
    let ticketsReleased = 0
    for (const r of (regs || []) as { id: string; user_id: string; payment_id: string | null }[]) {
      if (r.payment_id) {
        const { data: pay } = await db.from('appointment_payments').select('id, user_id, external_id, status').eq('id', r.payment_id).maybeSingle()
        if (pay && (await refreshPayment(db, await settingsOf(r.user_id), pay as never)) === 'paid') { await markPaymentPaid(db, r.payment_id); continue }
        await db.from('appointment_payments').update({ status: 'expired' }).eq('id', r.payment_id).eq('status', 'pending')
      }
      await db.from('event_registrations').update({ status: 'cancelled' }).eq('id', r.id).eq('status', 'pending_payment')
      ticketsReleased++
    }
    return { paid, released, ticketsReleased }
  })

  await step('reminders', async () => {
    const horizon = new Date(now + 8 * 86400_000).toISOString()
    const { data, error } = await db.from('appointments').select('*').in('status', ['pending', 'confirmed'])
      .gt('starts_at', new Date(now).toISOString()).lt('starts_at', horizon).order('starts_at').limit(500)
    if (error) throw error
    let sent = 0
    const allowed = new Map<string, boolean>()
    for (const a of (data || []) as AppointmentRow[]) {
      if (sent >= BATCH) break
      const s = await settingsOf(a.user_id)
      const due = dueReminders({ startsAt: Date.parse(a.starts_at), createdAt: Date.parse(a.created_at), offsets: s.reminder_offsets_min || [], sent: a.reminders_sent || [], now })
      if (!due.length) continue
      if (!allowed.has(a.user_id)) allowed.set(a.user_id, (await planAccess(a.user_id).catch(() => null))?.appointments === true)
      // Mark first (no double send if two runs overlap), then send.
      const upd = await db.from('appointments').update({ reminders_sent: [...(a.reminders_sent || []), ...due] }).eq('id', a.id).eq('reminders_sent', `{${(a.reminders_sent || []).join(',')}}`).select('id')
      if (!upd.data?.length || !allowed.get(a.user_id)) continue
      const ask = s.reminder_ask_confirm && !a.customer_confirmed_at
      if (await notifyCustomer(db, s, a, ask ? 'reminder_ask' : 'reminder')) sent++
    }
    return { sent }
  })

  await step('waitlist', () => expireOffers(db, settingsOf))

  if ((await googleConfig()) && new Date(now).getUTCMinutes() % 10 === 3) {
    await step('google', async () => {
      const { data, error } = await db.from('appointment_staff').select('id, user_id, google_refresh_token, google_calendar_id, google_synced_at')
        .not('google_refresh_token', 'is', null).eq('is_active', true).order('google_synced_at', { ascending: true, nullsFirst: true }).limit(30)
      if (error) throw error
      let ok = 0, failed = 0
      const later = (id: string, patch: Record<string, unknown> = {}) => db.from('appointment_staff').update({ google_synced_at: new Date().toISOString(), ...patch }).eq('id', id)
      for (const st of (data || []) as { id: string; user_id: string; google_refresh_token: string; google_calendar_id: string | null }[]) {
        try {
          if (!(await planAccess(st.user_id)).google) { await later(st.id); continue }
          await pullFromGoogle(db, await settingsOf(st.user_id), st)
          ok++
        } catch (e) {
          failed++
          await later(st.id, { google_sync_error: googleErrorText(e) })
        }
      }
      return { ok, failed }
    })
  }

  await step('sessions', async () => {
    const { error } = await db.from('appointment_wa_sessions').delete().lt('expires_at', new Date(now).toISOString())
    if (error) throw error
    return 'ok'
  })
  return out
}
