// CRM scheduling — every-minute jobs (netlify/functions/appointments-runner.mts
// → POST /api/appointments/cron). Each step is bounded and independent.
//
//   1. unpaid deposit holds / paid-ticket holds past their expiry: close the
//      payment page, then release the slot (and offer it to the waitlist)
//   2. reminders (settings.reminder_offsets_min, default 24 h and 2 h before)
//   3. waitlist offers nobody answered → next person
//   4. Google Calendar pull (every 10 minutes)
//   5. queue numbers of past days, expired WhatsApp conversation state
import { dueReminders } from './core'
import { pullFromGoogle, googleConfig, googleErrorText } from './google'
import { expireOffers } from './waitlist'
import { cancelRegistration, type RegistrationRow } from './events'
import { closeOldTickets } from './queue'
import {
  cancelAppointment, loadSettings, notifyCustomer, planAccess, withDefaults,
  type AppointmentRow, type DB, type Settings,
} from './server'
import { takeTurns } from '../take-turns'
import { selectAll } from '../reports/server'
import { isFinalFailure } from '../message-logs/reasons'

const BATCH = 100
/** The run ends after 26 s: reminders stop here and go on a minute later, so the steps after them still run. */
const REMINDERS_UNTIL_MS = 14_000
/** A reminder that could not be sent (number offline) is tried again until the appointment starts. */
const RETRY_MS = 10 * 60_000

type ReminderRow = Pick<AppointmentRow, 'id' | 'user_id' | 'starts_at' | 'created_at' | 'moved_at' | 'reminders_sent' | 'reminder_retry_at'>

export async function runSchedulingJobs(db: DB, now = Date.now()): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const started = Date.now()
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
    const overdue = new Date(now).toISOString()
    const { data, error } = await db.from('appointments').select('*').eq('status', 'pending_payment').lt('hold_expires_at', overdue).order('hold_expires_at').limit(BATCH)
    if (error) throw error
    let paid = 0, released = 0, failed = 0
    // Closing the payment page says whether the customer paid at the last moment.
    for (const a of (data || []) as AppointmentRow[]) {
      try {
        const after = await cancelAppointment(db, await settingsOf(a.user_id), a, { by: 'system', reason: 'deposit_unpaid', kind: 'hold_expired' })
        if (after.status === 'cancelled') released++; else paid++
      } catch (e) { failed++; console.error('[appointments cron] hold:', (e as Error)?.message) }
    }
    const { data: regs } = await db.from('event_registrations').select('*').eq('status', 'pending_payment').lt('hold_expires_at', overdue).order('hold_expires_at').limit(BATCH)
    let ticketsReleased = 0
    for (const r of (regs || []) as RegistrationRow[]) {
      try {
        if ((await cancelRegistration(db, await settingsOf(r.user_id), r, 'unpaid')).status === 'cancelled') ticketsReleased++
      } catch (e) { failed++; console.error('[appointments cron] ticket hold:', (e as Error)?.message) }
    }
    return { paid, released, ticketsReleased, ...(failed ? { failed } : {}) }
  })

  await step('reminders', async () => {
    // Everything that can be due; offsets are at most a week (settings.ts).
    const rows = await selectAll<ReminderRow>(db.from('appointments').select('id, user_id, starts_at, created_at, moved_at, reminders_sent, reminder_retry_at')
      .in('status', ['pending', 'confirmed']).gt('starts_at', new Date(now).toISOString()).lt('starts_at', new Date(now + 8 * 86400_000).toISOString()).order('starts_at').order('id'), 100_000)
    const owners = Array.from(new Set(rows.map(r => r.user_id))).filter(id => !settingsCache.has(id))
    for (let i = 0; i < owners.length; i += 200) {
      const { data, error } = await db.from('appointment_settings').select('*').in('user_id', owners.slice(i, i + 200))
      if (error) throw error
      for (const s of (data || []) as Settings[]) settingsCache.set(s.user_id, withDefaults(s.user_id, s))
    }
    const due = new Map<string, number[]>()
    for (const r of rows) {
      if (r.reminder_retry_at && Date.parse(r.reminder_retry_at) > now) continue
      const s = await settingsOf(r.user_id)
      const list = dueReminders({ startsAt: Date.parse(r.starts_at), createdAt: Date.parse(r.moved_at || r.created_at), offsets: s.reminder_offsets_min || [], sent: r.reminders_sent || [], now })
      if (list.length) due.set(r.id, list)
    }
    const allowed = new Map<string, boolean>()
    let sent = 0, failed = 0, left = due.size
    for (const r of takeTurns(rows.filter(x => due.has(x.id)), x => x.user_id)) {
      if (Date.now() - started > REMINDERS_UNTIL_MS) break
      left--
      const before = r.reminders_sent || []
      // Mark first (no double send if two runs overlap), then send.
      const upd = await db.from('appointments').update({ reminders_sent: [...before, ...due.get(r.id)!], reminder_retry_at: null })
        .eq('id', r.id).in('status', ['pending', 'confirmed']).eq('starts_at', r.starts_at).eq('reminders_sent', `{${before.join(',')}}`).select('*')
      const a = (upd.data as AppointmentRow[] | null)?.[0]
      if (!a) continue
      if (!allowed.has(a.user_id)) allowed.set(a.user_id, (await planAccess(a.user_id).catch(() => null))?.appointments === true)
      if (!allowed.get(a.user_id)) continue
      const s = await settingsOf(a.user_id)
      const ask = s.reminder_ask_confirm && !a.customer_confirmed_at
      const sending = await notifyCustomer(db, s, a, ask ? 'reminder_ask' : 'reminder')
      const again = !sending.ok && !isFinalFailure(sending.error)
      await db.from('appointments').update(sending.ok
        ? { reminder_error: null, ...(ask ? { reminder_asked_at: new Date().toISOString() } : {}) }
        : { reminder_error: String(sending.error || 'send_failed').slice(0, 300), ...(again ? { reminders_sent: before, reminder_retry_at: new Date(Date.now() + RETRY_MS).toISOString() } : {}) },
      ).eq('id', a.id).eq('starts_at', a.starts_at)
      if (sending.ok) sent++; else failed++
    }
    return { sent, ...(failed ? { failed } : {}), ...(left > 0 ? { left } : {}) }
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

  await step('queue', () => closeOldTickets(db, now))

  await step('sessions', async () => {
    const { error } = await db.from('appointment_wa_sessions').delete().lt('expires_at', new Date(now).toISOString())
    if (error) throw error
    return 'ok'
  })
  return out
}
