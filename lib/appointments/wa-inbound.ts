// CRM scheduling — replies from customers on WhatsApp (roadmap #38 #75).
// Called first by lib/bot-orchestrator.ts for every inbound message (Cloud
// API webhook and WhatsApp Web events). Returns true when the message was a
// scheduling reply and has been answered (the other bots then stay quiet).
//
//   • a booking keyword (settings.wa_keywords, e.g. "book" / "حجز") starts the
//     menu: service → day → time → name. Cloud API inside the 24 h window gets
//     interactive lists; WhatsApp Web gets numbered text menus.
//   • replies to a confirmation / reminder: 1 / YES = confirm, 2 = reschedule,
//     3 = cancel (only what the settings still allow). One number with several
//     appointments: 1 confirms all of them, 2 and 3 ask which one.
//   • YES to a waitlist offer books the freed slot.
import { supabaseAdmin } from '@/lib/supabase'
import { WAITLIST_WORDS } from '@/locales/dashboard/appointments/whatsapp'
import { cleanPhone, foldWord, keywordOf, matchesKeyword, parseChoice, westernDigits } from './core'
import { fmtDay, fmtTime, fmtMoney, fmtWhen, messageLang, sendCustomerMenu, sendCustomerText, waText, type Instance, type Lang } from './messaging'
import {
  availableSlots, bookAppointment, bookUrl, cancelAppointment, check, clearWaSession, customerCanChange, getAppointment, isUuid, loadServices, loadSettings, loadStaff,
  NotMigrated, notifyCustomer, planAccess, rescheduleAppointment, setWaSession, type AppointmentRow, type DB, type Settings,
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

/** One page of a longer list: with more than ten entries the last row opens the next page. */
function pageOf<T>(list: T[], offset = 0): { shown: T[]; more: boolean } {
  const rest = list.slice(offset)
  return rest.length > MAX_OPTIONS ? { shown: rest.slice(0, MAX_OPTIONS - 1), more: true } : { shown: rest, more: false }
}

async function startBooking(c: Ctx, offset = 0) {
  const services = (await loadServices(c.db, c.settings.user_id, { activeOnly: true, publicOnly: true }))
  if (!services.length) return say(c, waText(c.lang, 'no_services', { business: c.settings.business_name || '' }))
  if (services.length === 1) return askDay(c, services[0].id)
  const { shown, more } = pageOf(services, offset)
  await save(c, 'booking', { step: 'service', services: shown.map(s => s.id), ...(more ? { next: offset + shown.length } : {}) })
  await menu(c, waText(c.lang, 'menu_services', { business: c.settings.business_name || '' }), [
    ...shown.map(s => ({
      title: s.name,
      description: `${waText(c.lang, 'minutes', { n: s.duration_min })}${s.price > 0 ? ` · ${fmtMoney(s.price, c.settings.currency, c.lang)}` : ''}`,
    })),
    ...(more ? [{ title: waText(c.lang, 'more_services') }] : []),
  ])
}

/** Moving an appointment: which one, its staff member, and the other appointments the same question was about. */
interface Move { appointment_id: string; staff_id: string | null; rest?: string[] }
const moveOf = (st: Record<string, any>): Move => ({ appointment_id: st.appointment_id, staff_id: st.staff_id || null, rest: st.rest || [] })

async function askDay(c: Ctx, serviceId: string, move?: Move, offset = 0): Promise<unknown> {
  const kind = move ? 'reschedule' : 'booking'
  const services = await loadServices(c.db, c.settings.user_id, { activeOnly: !move })
  const service = services.find(s => s.id === serviceId)
  if (!service) return clearWaSession(c.db, c.settings.user_id, c.phone)
  let days = await nextOpenDays(c.db, c.settings, serviceId, 21, move && { staffId: move.staff_id, excludeAppointmentId: move.appointment_id })
  if (!days.length && move?.staff_id) {
    // Their staff member has no time (or left): offer the others.
    move = { ...move, staff_id: null }
    days = await nextOpenDays(c.db, c.settings, serviceId, 21, { excludeAppointmentId: move.appointment_id })
  }
  if (!days.length) {
    const waitlist = !move && c.settings.waitlist_enabled
    if (waitlist) await save(c, 'booking', { step: 'no_slots', service_id: serviceId })
    else await clearWaSession(c.db, c.settings.user_id, c.phone)
    return say(c, waText(c.lang, waitlist ? 'no_slots' : 'no_slots_plain', { service: service.name, business: c.settings.business_name || '' }))
  }
  const { shown, more } = pageOf(days, offset)
  await save(c, kind, { ...move, step: 'day', service_id: serviceId, days: shown.map(d => d.date), ...(more ? { next: offset + shown.length } : {}) })
  await menu(c, waText(c.lang, move ? 'menu_reschedule' : 'menu_days', { service: service.name }), [
    ...shown.map(d => ({ title: fmtDay(d.date, c.lang) })), ...(more ? [{ title: waText(c.lang, 'list_more') }] : []),
  ])
}

async function askSlot(c: Ctx, state: Record<string, any>, date: string, move?: Move): Promise<unknown> {
  const services = await loadServices(c.db, c.settings.user_id, { activeOnly: !move })
  const service = services.find(s => s.id === state.service_id)
  if (!service) return clearWaSession(c.db, c.settings.user_id, c.phone)
  const staff = await loadStaff(c.db, c.settings.user_id, { activeOnly: true })
  const [day] = await availableSlots(c.db, c.settings.user_id, c.settings, {
    service, staff, fromDate: date, days: 1, excludeAppointmentId: move?.appointment_id, ...(move?.staff_id ? { staffId: move.staff_id } : {}),
  })
  // Spread the choices over the day when there are more than fit in one menu.
  const all = day?.slots || []
  const step = Math.max(1, Math.ceil(all.length / MAX_OPTIONS))
  const slots = all.filter((_, i) => i % step === 0).slice(0, MAX_OPTIONS)
  if (!slots.length) return askDay(c, service.id, move)
  await save(c, move ? 'reschedule' : 'booking', { ...move, step: 'slot', service_id: service.id, date, slots })
  await menu(c, waText(c.lang, 'menu_slots', { day: fmtDay(date, c.lang) }), slots.map(s => ({ title: fmtTime(Date.parse(s.start), c.settings.timezone, c.lang) })))
}

/** The time went in the meantime; every other refusal is not about the time. */
const TIME_CODES = ['slot_taken', 'outside_hours', 'too_soon', 'invalid_time']

const sayFailed = (c: Ctx) => say(c, waText(c.lang, 'booking_failed', { book: bookUrl(c.settings), business: c.settings.business_name || '' }))

async function book(c: Ctx, state: Record<string, any>, name: string | null) {
  const slot = state.slot as { start: string; staff_id: string }
  const access = await planAccess(c.settings.user_id)
  await clearWaSession(c.db, c.settings.user_id, c.phone)
  const r = await bookAppointment(c.db, c.settings.user_id, c.settings, access, {
    serviceId: state.service_id, staffId: slot.staff_id, startsAt: slot.start, name, phone: c.phone, source: 'whatsapp', instance: c.instance,
  })
  if (r.ok) return
  if (!TIME_CODES.includes(r.code)) { console.error('[appointments] WhatsApp booking refused:', r.code); return sayFailed(c) }
  await say(c, waText(c.lang, 'slot_taken'))
  return askDay(c, state.service_id)
}

async function contactName(c: Ctx): Promise<string | null> {
  if (c.contactId) {
    const { data } = await c.db.from('contacts').select('name').eq('id', c.contactId).maybeSingle()
    const n = (data as { name?: string } | null)?.name
    if (n) return n
  }
  return c.contactName
}

// ── Answers to a confirmation or reminder ─────────────────────────────────────

/** The appointments a question was about that can still be answered. */
async function askedAbout(c: Ctx, ids: unknown[]): Promise<AppointmentRow[]> {
  const list = Array.from(new Set(ids.filter(isUuid)))
  if (!list.length) return []
  const rows = check(await c.db.from('appointments').select('*').eq('user_id', c.settings.user_id).in('id', list).in('status', ['pending', 'confirmed'])
    .gt('starts_at', new Date().toISOString()).order('starts_at')) as AppointmentRow[]
  return rows || []
}

/** The question stays open for the appointments that are left. */
async function keepAsking(c: Ctx, ids: string[]) {
  const left = await askedAbout(c, ids)
  if (!left.length) return clearWaSession(c.db, c.settings.user_id, c.phone)
  return setWaSession(c.db, c.settings.user_id, c.phone, c.instance?.id || null, 'reminder', { ids: left.map(a => a.id) }, new Date(left[left.length - 1].starts_at))
}

/**
 * A bare "1" or "ok" answers our question only while it is the last thing we
 * wrote: after a later message (a person in the chat, a campaign, another
 * question) it means that one.
 */
async function wroteSince(c: Ctx): Promise<boolean> {
  if (!c.contactId) return false
  const { data } = await c.db.from('messages').select('meta').eq('user_id', c.settings.user_id).eq('contact_id', c.contactId).eq('direction', 'outbound')
    .order('created_at', { ascending: false }).limit(1)
  const last = (data as { meta: { source?: string } | null }[] | null)?.[0]
  return !!last && last.meta?.source !== 'appointments'
}

async function changeAppointment(c: Ctx, action: 'cancel' | 'move', a: AppointmentRow, rest: string[]): Promise<void> {
  if (!customerCanChange(c.settings, a) || (action === 'move' && !a.service_id)) {
    await keepAsking(c, [a.id, ...rest])
    await say(c, waText(c.lang, 'cancel_too_late', { business: c.settings.business_name || '' }))
    return
  }
  if (action === 'move') { await askDay(c, a.service_id as string, { appointment_id: a.id, staff_id: a.staff_id, rest }); return }
  await keepAsking(c, rest)
  await cancelAppointment(c.db, c.settings, a, { by: 'customer' })
}

async function answerReminder(c: Ctx, s: Session): Promise<boolean> {
  const st = s.state || {}
  const kw = keywordOf(c.text)
  const list = await askedAbout(c, st.ids || [st.appointment_id])
  if (!list.length) { await clearWaSession(c.db, c.settings.user_id, c.phone); return false }
  const ids = list.map(a => a.id)

  if (s.kind === 'which') {
    const n = choice(c, (st.options || []).length)
    if (!n) return invalid(c, 'which', st)
    const a = list.find(x => x.id === st.options[n - 1])
    if (!a) { await keepAsking(c, ids); return false }
    await changeAppointment(c, st.action, a, ids.filter(id => id !== a.id))
    return true
  }

  const n = s.kind === 'reminder' ? parseChoice(c.text, 3) : null
  const action = n === 1 || kw === 'yes' || kw === 'confirm' ? 'confirm' : n === 2 || kw === 'reschedule' ? 'move' : n === 3 || kw === 'cancel' ? 'cancel' : null
  if (!action || ((n || kw === 'yes') && await wroteSince(c))) return false
  if (action === 'confirm') {
    const at = new Date().toISOString()
    const done = check(await c.db.from('appointments').update({ customer_confirmed_at: at, status: 'confirmed', updated_at: at }).in('id', ids).in('status', ['pending', 'confirmed']).select('*')) as AppointmentRow[]
    await clearWaSession(c.db, c.settings.user_id, c.phone)
    if (done.length === 1) await notifyCustomer(c.db, c.settings, done[0], 'confirmed_reply', { instance: c.instance })
    else await say(c, waText(c.lang, 'confirmed_many', { name: list[0].customer_name || '', list: (await describe(c, list)).map(x => `• ${x.title} — ${x.description}`).join('\n') }))
    return true
  }
  if (list.length === 1) { await changeAppointment(c, action, list[0], []); return true }
  const options = list.slice(0, MAX_OPTIONS)
  await save(c, 'which', { ids, action, options: options.map(a => a.id) })
  await menu(c, waText(c.lang, action === 'cancel' ? 'which_cancel' : 'which_move'), await describe(c, options))
  return true
}

/** "Tue 15 Dec, 10:30" + the service, for messages about several appointments. */
async function describe(c: Ctx, list: AppointmentRow[]) {
  const services = await loadServices(c.db, c.settings.user_id)
  return list.map(a => ({ title: fmtWhen(a.starts_at, c.settings.timezone, c.lang), description: services.find(s => s.id === a.service_id)?.name || c.settings.business_name || '' }))
}

// ── Sessions ──────────────────────────────────────────────────────────────────

async function continueSession(c: Ctx, s: Session): Promise<boolean> {
  const st = s.state || {}
  const kw = keywordOf(c.text)

  if (s.kind === 'confirm' || s.kind === 'reminder' || s.kind === 'which') return answerReminder(c, s)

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
    const move = kind === 'reschedule' ? moveOf(st) : undefined
    if (westernDigits(c.text) === '0') {
      if (move) await askDay(c, st.service_id, move)
      else await startBooking(c)
      return true
    }
    if (st.step === 'service') {
      const n = choice(c, (st.services || []).length + (st.next ? 1 : 0))
      if (!n) return invalid(c, kind, st)
      if (n > st.services.length) await startBooking(c, st.next)
      else await askDay(c, st.services[n - 1])
      return true
    }
    if (st.step === 'no_slots') {
      await clearWaSession(c.db, c.settings.user_id, c.phone)
      if (!WAITLIST_WORDS.includes(foldWord(c.text).replace(/[.!؟?،,]+$/, ''))) return false
      await joinWaitlist(c.db, c.settings.user_id, { serviceId: st.service_id, phone: c.phone, name: await contactName(c), contactId: c.contactId })
      const services = await loadServices(c.db, c.settings.user_id)
      await say(c, waText(c.lang, 'waitlist_joined', { service: services.find(x => x.id === st.service_id)?.name || '' }))
      return true
    }
    if (st.step === 'day') {
      const n = choice(c, (st.days || []).length + (st.next ? 1 : 0))
      if (!n) return invalid(c, kind, st)
      if (n > st.days.length) await askDay(c, st.service_id, move, st.next)
      else await askSlot(c, st, st.days[n - 1], move)
      return true
    }
    if (st.step === 'slot') {
      const n = choice(c, (st.slots || []).length)
      if (!n) return invalid(c, kind, st)
      const slot = st.slots[n - 1]
      if (move) {
        await keepAsking(c, move.rest || [])
        const a = await getAppointment(c.db, c.settings.user_id, String(move.appointment_id || ''))
        // Minutes have passed since the menu: the same rule once more.
        if (!a || !customerCanChange(c.settings, a)) { await say(c, waText(c.lang, 'cancel_too_late', { business: c.settings.business_name || '' })); return true }
        const r = await rescheduleAppointment(c.db, c.settings, a, { startsAt: slot.start, staffId: slot.staff_id, byCustomer: true })
        if (r.ok) return true
        if (!TIME_CODES.includes(r.code)) { await sayFailed(c); return true }
        await say(c, waText(c.lang, 'slot_taken'))
        await askDay(c, st.service_id, move)
        return true
      }
      const name = await contactName(c)
      if (name) { await book(c, { ...st, slot }, name); return true }
      await save(c, 'booking', { ...st, invalid: 0, step: 'name', slot })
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
