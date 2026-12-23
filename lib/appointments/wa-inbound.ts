// CRM scheduling — replies from customers on WhatsApp (roadmap #38 #75).
// Called first by lib/bot-orchestrator.ts for every inbound message (Cloud
// API webhook and WhatsApp Web events). Returns true when the message was a
// scheduling reply and has been answered (the other bots then stay quiet).
//
//   • a booking keyword (settings.wa_keywords, e.g. "book" / "حجز") starts the
//     menu: service → day → time → name. Cloud API inside the 24 h window gets
//     interactive lists; WhatsApp Web gets numbered text menus.
//   • replies to a confirmation / reminder: 1 / YES = confirm, 2 = reschedule,
//     3 = cancel.
//   • YES to a waitlist offer books the freed slot.
import { supabaseAdmin } from '@/lib/supabase'
import { WAITLIST_WORDS } from '@/locales/dashboard/appointments/whatsapp'
import { cleanPhone, keywordOf, matchesKeyword, parseChoice, westernDigits } from './core'
import { fmtDay, fmtTime, fmtMoney, messageLang, sendCustomerMenu, sendCustomerText, waText, type Instance, type Lang } from './messaging'
import {
  availableSlots, bookAppointment, cancelAppointment, check, clearWaSession, getAppointment, loadServices, loadSettings, loadStaff,
  NotMigrated, planAccess, rescheduleAppointment, setWaSession, type DB, type Settings,
} from './server'
import { acceptOffer, joinWaitlist, nextOpenDays } from './waitlist'

const SESSION_MIN = 30
const MAX_OPTIONS = 10

interface Session { kind: string; state: Record<string, any>; expires_at: string }

export async function handleSchedulingReply(p: {
  instance: Record<string, any>; from: string; text: string | null | undefined; replyId?: string | null
  contactId: string | null; contactName?: string | null
}): Promise<boolean> {
  const text = (p.text || '').trim()
  if (!text && !p.replyId) return false
  if (p.from.includes('@')) return false // never in groups; a hidden number ("…@lid") cannot book
  const userId = String(p.instance?.user_id || '')
  const phone = cleanPhone(p.from)
  if (!userId || phone.length < 7) return false
  const db = supabaseAdmin()
  try {
    const { data: sess, error } = await db.from('appointment_wa_sessions').select('kind, state, expires_at').eq('user_id', userId).eq('phone', phone).maybeSingle()
    if (error) return false // table missing (migration 170 not applied) or DB hiccup: let the bots answer
    const session = sess && Date.parse((sess as Session).expires_at) > Date.now() ? (sess as Session) : null
    if (!session && text.length > 40) return false // cheap exit: keywords are short
    const settings = await loadSettings(db, userId)
    const access = await planAccess(userId)
    if (!access.appointments) return false
    const lang = await messageLang(db, userId, settings.message_language)
    const instance = p.instance as Instance
    const ctx: Ctx = { db, settings, lang, instance, phone, contactId: p.contactId, contactName: p.contactName || null, text, replyId: p.replyId || null }

    if (session) {
      const handled = await continueSession(ctx, session)
      if (handled) return true
    }
    if (settings.wa_booking_enabled && settings.booking_enabled && matchesKeyword(text, settings.wa_keywords)) {
      await startBooking(ctx)
      return true
    }
    return false
  } catch (e) {
    if (!(e instanceof NotMigrated)) console.error('[appointments] inbound reply error:', (e as Error)?.message)
    return false
  }
}

interface Ctx {
  db: DB; settings: Settings; lang: Lang; instance: Instance; phone: string
  contactId: string | null; contactName: string | null; text: string; replyId: string | null
}

const say = (c: Ctx, text: string) => sendCustomerText({ db: c.db, userId: c.settings.user_id, instance: c.instance, phone: c.phone, text, contactId: c.contactId })
const save = (c: Ctx, kind: string, state: Record<string, unknown>, ttl = SESSION_MIN) => setWaSession(c.db, c.settings.user_id, c.phone, c.instance?.id || null, kind, state, ttl)

/** The option picked: interactive row id "appt:<n>" or a typed number. */
function choice(c: Ctx, count: number): number | null {
  if (c.replyId) {
    const m = /^appt:(\d{1,2})$/.exec(c.replyId)
    if (m) { const n = Number(m[1]); return n >= 1 && n <= count ? n : null }
  }
  // Interactive replies also arrive as their row title "3. Tue 10:30".
  const lead = /^\s*(\d{1,2})[.)]\s/.exec(westernDigits(c.text))
  if (lead) { const n = Number(lead[1]); if (n >= 1 && n <= count) return n }
  return parseChoice(c.text, count)
}

async function menu(c: Ctx, header: string, options: { title: string; description?: string }[]) {
  return sendCustomerMenu({
    db: c.db, userId: c.settings.user_id, instance: c.instance, phone: c.phone, contactId: c.contactId, lang: c.lang,
    header, footer: waText(c.lang, 'menu_footer'),
    options: options.slice(0, MAX_OPTIONS).map((o, i) => ({ id: `appt:${i + 1}`, ...o })),
  })
}

/** Invalid answer: say so once; the second time give the conversation back to the other bots. */
async function invalid(c: Ctx, kind: string, state: Record<string, any>): Promise<boolean> {
  if ((state.invalid || 0) >= 1) { await clearWaSession(c.db, c.settings.user_id, c.phone); return false }
  await save(c, kind, { ...state, invalid: 1 })
  await say(c, waText(c.lang, 'invalid_choice'))
  return true
}

// ── Booking menu ──────────────────────────────────────────────────────────────

async function startBooking(c: Ctx) {
  const services = (await loadServices(c.db, c.settings.user_id, { activeOnly: true, publicOnly: true }))
  if (!services.length) return say(c, waText(c.lang, 'no_slots', { service: c.settings.business_name || '' }))
  if (services.length === 1) return askDay(c, services[0].id)
  await save(c, 'booking', { step: 'service', services: services.slice(0, MAX_OPTIONS).map(s => s.id) })
  await menu(c, waText(c.lang, 'menu_services', { business: c.settings.business_name || '' }), services.map(s => ({
    title: s.name,
    description: `${s.duration_min} min${s.price > 0 ? ` · ${fmtMoney(s.price, c.settings.currency, c.lang)}` : ''}`,
  })))
}

async function askDay(c: Ctx, serviceId: string, kind: 'booking' | 'reschedule' = 'booking', extra: Record<string, unknown> = {}) {
  const services = await loadServices(c.db, c.settings.user_id, { activeOnly: true })
  const service = services.find(s => s.id === serviceId)
  if (!service) return clearWaSession(c.db, c.settings.user_id, c.phone)
  const days = (await nextOpenDays(c.db, c.settings, serviceId, 21)).slice(0, MAX_OPTIONS)
  if (!days.length) {
    await save(c, 'booking', { step: 'no_slots', service_id: serviceId })
    await say(c, waText(c.lang, 'no_slots', { service: service.name }))
    return
  }
  await save(c, kind, { ...extra, step: 'day', service_id: serviceId, days: days.map(d => d.date) })
  const header = kind === 'reschedule' ? waText(c.lang, 'menu_reschedule', { service: service.name }) : waText(c.lang, 'menu_days', { service: service.name })
  await menu(c, header, days.map(d => ({ title: fmtDay(d.date, c.lang) })))
}

async function askSlot(c: Ctx, kind: 'booking' | 'reschedule', state: Record<string, any>, date: string) {
  const services = await loadServices(c.db, c.settings.user_id, { activeOnly: true })
  const service = services.find(s => s.id === state.service_id)
  if (!service) return clearWaSession(c.db, c.settings.user_id, c.phone)
  const staff = await loadStaff(c.db, c.settings.user_id, { activeOnly: true })
  const [day] = await availableSlots(c.db, c.settings.user_id, c.settings, {
    service, staff, fromDate: date, days: 1, excludeAppointmentId: state.appointment_id,
    ...(kind === 'reschedule' && state.staff_id ? { staffId: state.staff_id } : {}),
  })
  // Spread the choices over the day when there are more than fit in one menu.
  const all = day?.slots || []
  const step = Math.max(1, Math.ceil(all.length / MAX_OPTIONS))
  const slots = all.filter((_, i) => i % step === 0).slice(0, MAX_OPTIONS)
  if (!slots.length) return askDay(c, service.id, kind, kind === 'reschedule' ? { appointment_id: state.appointment_id, staff_id: state.staff_id } : {})
  await save(c, kind, { ...state, invalid: 0, step: 'slot', date, slots })
  await menu(c, waText(c.lang, 'menu_slots', { day: fmtDay(date, c.lang) }), slots.map(s => ({ title: fmtTime(Date.parse(s.start), c.settings.timezone, c.lang) })))
}

async function book(c: Ctx, state: Record<string, any>, name: string | null) {
  const slot = state.slot as { start: string; staff_id: string }
  const access = await planAccess(c.settings.user_id)
  await clearWaSession(c.db, c.settings.user_id, c.phone)
  const r = await bookAppointment(c.db, c.settings.user_id, c.settings, access, {
    serviceId: state.service_id, staffId: slot.staff_id, startsAt: slot.start, name, phone: c.phone, source: 'whatsapp', instance: c.instance,
  })
  if (!r.ok) {
    await say(c, waText(c.lang, 'slot_taken'))
    return askDay(c, state.service_id)
  }
}

async function contactName(c: Ctx): Promise<string | null> {
  if (c.contactId) {
    const { data } = await c.db.from('contacts').select('name').eq('id', c.contactId).maybeSingle()
    const n = (data as { name?: string } | null)?.name
    if (n) return n
  }
  return c.contactName
}

// ── Sessions ──────────────────────────────────────────────────────────────────

async function continueSession(c: Ctx, s: Session): Promise<boolean> {
  const st = s.state || {}
  const kw = keywordOf(c.text)

  if (s.kind === 'confirm' || s.kind === 'reminder') {
    const a = await getAppointment(c.db, c.settings.user_id, String(st.appointment_id || ''))
    if (!a || !['pending', 'confirmed'].includes(a.status)) { await clearWaSession(c.db, c.settings.user_id, c.phone); return false }
    const n = s.kind === 'reminder' ? parseChoice(c.text, 3) : null
    if (n === 1 || kw === 'yes' || kw === 'confirm') {
      const r = await c.db.from('appointments').update({ customer_confirmed_at: new Date().toISOString(), status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', a.id).select('*').single()
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      const { notifyCustomer } = await import('./server')
      await notifyCustomer(c.db, c.settings, check(r) as never, 'confirmed_reply', { instance: c.instance })
      return true
    }
    if (n === 2 || kw === 'reschedule') {
      if (!a.service_id) return false
      await askDay(c, a.service_id, 'reschedule', { appointment_id: a.id, staff_id: a.staff_id })
      return true
    }
    if (n === 3 || kw === 'cancel') {
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      if (!c.settings.allow_customer_cancel || Date.parse(a.starts_at) - Date.now() < c.settings.cancel_notice_min * 60_000) {
        await say(c, waText(c.lang, 'cancel_too_late', { business: c.settings.business_name || '' }))
        return true
      }
      await cancelAppointment(c.db, c.settings, a, { by: 'customer' })
      return true
    }
    return false
  }

  if (s.kind === 'waitlist_offer') {
    if (kw === 'yes' || kw === 'confirm' || parseChoice(c.text, 1) === 1) {
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      const r = await acceptOffer(c.db, c.settings, String(st.waitlist_id || ''))
      if (r !== 'booked') await say(c, waText(c.lang, 'waitlist_taken'))
      return true
    }
    if (kw === 'no') {
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      // Decline → expire now so the cron offers the slot to the next person.
      await c.db.from('appointment_waitlist').update({ offer_expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', String(st.waitlist_id || '')).eq('status', 'offered')
      return true
    }
    return false
  }

  if (s.kind === 'booking' || s.kind === 'reschedule') {
    const kind = s.kind as 'booking' | 'reschedule'
    if (westernDigits(c.text) === '0') {
      if (kind === 'booking') await startBooking(c)
      else await askDay(c, st.service_id, 'reschedule', { appointment_id: st.appointment_id, staff_id: st.staff_id })
      return true
    }
    if (st.step === 'service') {
      const n = choice(c, (st.services || []).length)
      if (!n) return invalid(c, kind, st)
      await askDay(c, st.services[n - 1])
      return true
    }
    if (st.step === 'no_slots') {
      if (WAITLIST_WORDS.includes(c.text.toLowerCase())) {
        await clearWaSession(c.db, c.settings.user_id, c.phone)
        await joinWaitlist(c.db, c.settings.user_id, { serviceId: st.service_id, phone: c.phone, name: await contactName(c), contactId: c.contactId })
        const services = await loadServices(c.db, c.settings.user_id)
        await say(c, waText(c.lang, 'waitlist_joined', { service: services.find(x => x.id === st.service_id)?.name || '' }))
        return true
      }
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      return false
    }
    if (st.step === 'day') {
      const n = choice(c, (st.days || []).length)
      if (!n) return invalid(c, kind, st)
      await askSlot(c, kind, st, st.days[n - 1])
      return true
    }
    if (st.step === 'slot') {
      const n = choice(c, (st.slots || []).length)
      if (!n) return invalid(c, kind, st)
      const slot = st.slots[n - 1]
      if (kind === 'reschedule') {
        await clearWaSession(c.db, c.settings.user_id, c.phone)
        const a = await getAppointment(c.db, c.settings.user_id, String(st.appointment_id || ''))
        if (!a) return true
        const r = await rescheduleAppointment(c.db, c.settings, a, { startsAt: slot.start, staffId: slot.staff_id })
        if (!r.ok) await askDay(c, st.service_id, 'reschedule', { appointment_id: st.appointment_id, staff_id: st.staff_id })
        return true
      }
      const name = await contactName(c)
      if (name) { await book(c, { ...st, slot }, name); return true }
      await save(c, 'booking', { ...st, step: 'name', slot })
      await say(c, waText(c.lang, 'ask_name'))
      return true
    }
    if (st.step === 'name') {
      const name = c.text.replace(/\s+/g, ' ').trim().slice(0, 80)
      if (name.length < 2) return invalid(c, kind, st)
      if (c.contactId) await c.db.from('contacts').update({ name }).eq('id', c.contactId).is('name', null)
      await book(c, st, name)
      return true
    }
  }
  return false
}


const RECENT_MS = 30 * 60_000

/**
 * Early claim, called by the inbound webhooks right after the opt-out check
 * (before support surveys, COD confirmations, growth and commerce keywords):
 * a reply to a scheduling prompt sent in the last 30 minutes, or a tap on one
 * of our list rows ("appt:<n>"), belongs to scheduling — so "1", "YES" or a
 * list title is never taken as a survey score or a COD answer. Older
 * scheduling sessions (e.g. a reminder from yesterday) keep their normal
 * place in runInboundBots, after the other flows.
 */
export async function handleRecentSchedulingReply(p: Parameters<typeof handleSchedulingReply>[0]): Promise<boolean> {
  const userId = String(p.instance?.user_id || '')
  const phone = cleanPhone(p.from)
  if (!userId || phone.length < 7) return false
  if (!(p.replyId && /^appt:\d{1,2}$/.test(p.replyId))) {
    const { data, error } = await supabaseAdmin().from('appointment_wa_sessions').select('updated_at, expires_at').eq('user_id', userId).eq('phone', phone).maybeSingle()
    const s = data as { updated_at: string; expires_at: string } | null
    if (error || !s || Date.parse(s.expires_at) <= Date.now() || Date.now() - Date.parse(s.updated_at) > RECENT_MS) return false
  }
  return handleSchedulingReply(p)
}
