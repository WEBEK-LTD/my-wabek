// CRM scheduling — waitlist (roadmap #75). Server-side.
//
// When a slot frees up (cancellation, reschedule, expired deposit hold) it is
// offered on WhatsApp to the first person waiting for that service (and that
// staff member, if they asked for one; and that day, if they gave one). They
// reply YES within `waitlist_offer_minutes`; otherwise the cron offers it to
// the next person. Each person is offered a given slot once.
import { addDays, dateKeyIn } from './core'
import { fmtWhen, messageLang, pickInstance, sendCustomerText, waText } from './messaging'
import {
  availableSlots, bookAppointment, check, loadServices, loadStaff, planAccess, setWaSession, clearWaSession,
  type DB, type Settings,
} from './server'

export interface WaitlistRow {
  id: string; user_id: string; service_id: string | null; staff_id: string | null; contact_id: string | null
  customer_name: string | null; customer_phone: string; preferred_date: string | null; notes: string | null
  status: string; offer_starts_at: string | null; offer_staff_id: string | null; offer_expires_at: string | null
  offers_count: number; appointment_id: string | null; created_at: string
}

/** Whether the slot can still be booked for this service and staff member. */
async function slotStillFree(db: DB, settings: Settings, serviceId: string, staffId: string, startsAt: string): Promise<boolean> {
  const services = await loadServices(db, settings.user_id, { activeOnly: true })
  const service = services.find(s => s.id === serviceId)
  if (!service) return false
  const staff = await loadStaff(db, settings.user_id, { activeOnly: true })
  const day = dateKeyIn(Date.parse(startsAt), settings.timezone)
  const days = await availableSlots(db, settings.user_id, settings, { service, staff, staffId, fromDate: day, days: 1, ignoreNotice: true })
  return days[0]?.slots.some(s => s.start === new Date(startsAt).toISOString()) || false
}

/** Offers a freed slot to the next eligible person. Returns the offered entry id. */
export async function offerFreedSlot(db: DB, settings: Settings, slot: { serviceId: string; staffId: string; startsAt: string }): Promise<string | null> {
  if (!settings.waitlist_enabled) return null
  const startIso = new Date(slot.startsAt).toISOString()
  if (Date.parse(startIso) < Date.now() + 15 * 60_000) return null
  const access = await planAccess(settings.user_id).catch(() => null)
  if (!access?.appointments) return null
  if (!(await slotStillFree(db, settings, slot.serviceId, slot.staffId, startIso))) return null

  // Someone already holds an offer for this exact slot → wait for their answer.
  const { data: holding } = await db.from('appointment_waitlist').select('id').eq('user_id', settings.user_id)
    .eq('status', 'offered').eq('offer_starts_at', startIso).eq('offer_staff_id', slot.staffId).limit(1)
  if (holding?.length) return null

  const rows = (check(await db.from('appointment_waitlist').select('*').eq('user_id', settings.user_id)
    .eq('service_id', slot.serviceId).eq('status', 'waiting').order('created_at').limit(50)) || []) as WaitlistRow[]
  const day = dateKeyIn(Date.parse(startIso), settings.timezone)
  const next = rows.find(w =>
    (!w.staff_id || w.staff_id === slot.staffId) &&
    (!w.preferred_date || w.preferred_date === day) &&
    !(w.offer_starts_at && new Date(w.offer_starts_at).toISOString() === startIso)) // offered this slot before
  if (!next) return null

  const expires = new Date(Date.now() + settings.waitlist_offer_minutes * 60_000).toISOString()
  const upd = await db.from('appointment_waitlist').update({
    status: 'offered', offer_starts_at: startIso, offer_staff_id: slot.staffId, offer_expires_at: expires,
    offers_count: (next.offers_count || 0) + 1, updated_at: new Date().toISOString(),
  }).eq('id', next.id).eq('status', 'waiting').select('id')
  if (!upd.data?.length) return null

  const lang = await messageLang(db, settings.user_id, settings.message_language)
  const services = await loadServices(db, settings.user_id)
  const service = services.find(s => s.id === slot.serviceId)
  const instance = await pickInstance(db, settings.user_id, settings.instance_id)
  const when = fmtWhen(startIso, settings.timezone, lang)
  const r = await sendCustomerText({
    db, userId: settings.user_id, instance, phone: next.customer_phone, contactId: next.contact_id,
    text: waText(lang, 'waitlist_offer', { name: next.customer_name || '', when, service: service?.name || '', business: settings.business_name || '', minutes: settings.waitlist_offer_minutes }),
    template: { name: settings.wa_template_name, lang: settings.wa_template_lang, params: [next.customer_name || '-', service?.name || '-', when] },
  })
  if (r.ok) {
    await setWaSession(db, settings.user_id, next.customer_phone, instance?.id || null, 'waitlist_offer', { waitlist_id: next.id }, settings.waitlist_offer_minutes + 5)
  } else {
    // Could not reach them: give the slot to the next person right away.
    await db.from('appointment_waitlist').update({ status: 'waiting', offer_expires_at: null, updated_at: new Date().toISOString() }).eq('id', next.id)
    return offerFreedSlot(db, settings, slot)
  }
  return next.id
}

/** The customer answered YES to an offer. */
export async function acceptOffer(db: DB, settings: Settings, entryId: string): Promise<'booked' | 'taken' | 'expired'> {
  const { data } = await db.from('appointment_waitlist').select('*').eq('id', entryId).eq('user_id', settings.user_id).maybeSingle()
  const w = data as WaitlistRow | null
  if (!w || w.status !== 'offered' || !w.offer_starts_at || !w.service_id) return 'expired'
  if (w.offer_expires_at && Date.parse(w.offer_expires_at) < Date.now()) return 'expired'
  const access = await planAccess(settings.user_id)
  const r = await bookAppointment(db, settings.user_id, settings, access, {
    serviceId: w.service_id, staffId: w.offer_staff_id, startsAt: w.offer_starts_at,
    name: w.customer_name, phone: w.customer_phone, source: 'waitlist', notes: w.notes,
  })
  if (!r.ok) {
    await db.from('appointment_waitlist').update({ status: 'waiting', offer_expires_at: null, updated_at: new Date().toISOString() }).eq('id', w.id)
    return 'taken'
  }
  await db.from('appointment_waitlist').update({ status: 'booked', appointment_id: r.appointment.id, updated_at: new Date().toISOString() }).eq('id', w.id)
  return 'booked'
}

/** Cron: unanswered offers go back to waiting and the slot moves on to the next person. */
export async function expireOffers(db: DB, loadSettingsFn: (userId: string) => Promise<Settings>, limit = 50): Promise<number> {
  const { data } = await db.from('appointment_waitlist').select('*').eq('status', 'offered').lt('offer_expires_at', new Date().toISOString()).limit(limit)
  let n = 0
  for (const w of (data || []) as WaitlistRow[]) {
    const upd = await db.from('appointment_waitlist').update({ status: 'waiting', offer_expires_at: null, updated_at: new Date().toISOString() })
      .eq('id', w.id).eq('status', 'offered').select('id')
    if (!upd.data?.length) continue
    n++
    await clearWaSession(db, w.user_id, w.customer_phone).catch(() => {})
    if (w.service_id && w.offer_staff_id && w.offer_starts_at) {
      const settings = await loadSettingsFn(w.user_id)
      await offerFreedSlot(db, settings, { serviceId: w.service_id, staffId: w.offer_staff_id, startsAt: w.offer_starts_at }).catch(() => {})
    }
  }
  return n
}

/** Adds someone to the waitlist (dashboard, public page, WhatsApp). */
export async function joinWaitlist(db: DB, userId: string, p: { serviceId: string; staffId?: string | null; phone: string; name?: string | null; preferredDate?: string | null; notes?: string | null; contactId?: string | null }) {
  // One open entry per person and service.
  const { data: existing } = await db.from('appointment_waitlist').select('id').eq('user_id', userId).eq('service_id', p.serviceId)
    .eq('customer_phone', p.phone).in('status', ['waiting', 'offered']).limit(1)
  if (existing?.length) return existing[0] as { id: string }
  return check(await db.from('appointment_waitlist').insert({
    user_id: userId, service_id: p.serviceId, staff_id: p.staffId || null, customer_phone: p.phone,
    customer_name: p.name || null, preferred_date: p.preferredDate || null, notes: p.notes || null, contact_id: p.contactId || null,
  }).select('id').single()) as { id: string }
}

/** Next days that have any slot for a service (used by the WhatsApp menu). */
export async function nextOpenDays(db: DB, settings: Settings, serviceId: string, maxDays = 14): Promise<{ date: string; count: number }[]> {
  const services = await loadServices(db, settings.user_id, { activeOnly: true })
  const service = services.find(s => s.id === serviceId)
  if (!service) return []
  const staff = await loadStaff(db, settings.user_id, { activeOnly: true })
  const from = dateKeyIn(Date.now(), settings.timezone)
  const days = await availableSlots(db, settings.user_id, settings, { service, staff, fromDate: from, days: Math.min(maxDays, settings.max_advance_days + 1) })
  return days.filter(d => d.slots.length).map(d => ({ date: d.date, count: d.slots.length }))
}

export { addDays }
