// CRM scheduling — waitlist (roadmap #75). Server-side.
//
// When a slot frees up (cancellation, reschedule, expired deposit hold) it is
// offered on WhatsApp to the first person waiting for that service (and that
// staff member, if they asked for one; and that day, if they gave one). They
// reply YES within `waitlist_offer_minutes`; otherwise the cron offers it to
// the next person. Each person is offered a given slot once.
import { addDays, dateKeyIn } from './core'
import { isFinalFailure } from '../message-logs/reasons'
import { selectAll } from '../reports/server'
import { storedForms } from '../integrations/util'
import { fmtWhen, messageLang, pickInstance, sendCustomerText, waText } from './messaging'
import {
  availableSlots, bookAppointment, check, loadServices, loadStaff, planAccess, setWaSession, clearWaSession,
  type DB, type Settings,
} from './server'

/** People tried in one go when messages do not arrive, and minutes until a number that is offline is tried again. */
const MAX_TRIES = 20
const RETRY_MIN = 5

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

  const day = dateKeyIn(Date.parse(startIso), settings.timezone)
  const rows = await selectAll<WaitlistRow>(db.from('appointment_waitlist').select('*').eq('user_id', settings.user_id)
    .eq('service_id', slot.serviceId).eq('status', 'waiting')
    .or(`staff_id.is.null,staff_id.eq.${slot.staffId}`).or(`preferred_date.is.null,preferred_date.eq.${day}`).order('created_at').order('id'), 5000)
  const candidates = rows.filter(w => !(w.offer_starts_at && new Date(w.offer_starts_at).toISOString() === startIso)) // offered this slot before
  if (!candidates.length) return null

  const lang = await messageLang(db, settings.user_id, settings.message_language)
  const service = (await loadServices(db, settings.user_id)).find(s => s.id === slot.serviceId)
  const instance = await pickInstance(db, settings.user_id, settings.instance_id)
  const when = fmtWhen(startIso, settings.timezone, lang)
  // Somebody who cannot be reached does not count as asked: the next person gets the offer.
  for (const next of candidates.slice(0, MAX_TRIES)) {
    const mine = (patch: Record<string, unknown>, status: string) =>
      db.from('appointment_waitlist').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', next.id).eq('status', status).select('id')
    const upd = await mine({
      status: 'offered', offer_starts_at: startIso, offer_staff_id: slot.staffId, offers_count: (next.offers_count || 0) + 1,
      offer_expires_at: new Date(Date.now() + settings.waitlist_offer_minutes * 60_000).toISOString(),
    }, 'waiting')
    if (!upd.data?.length) continue
    const name = next.customer_name || ''
    const r = await sendCustomerText({
      db, userId: settings.user_id, instance, phone: next.customer_phone, contactId: next.contact_id,
      text: waText(lang, 'waitlist_offer', { name, when, service: service?.name || '', business: settings.business_name || '', minutes: settings.waitlist_offer_minutes }),
      messageKind: { kind: 'appointments_waitlist_offer', params: [name || '-', service?.name || '-', when, settings.business_name || '-'] },
    })
    if (r.ok) {
      await setWaSession(db, settings.user_id, next.customer_phone, instance?.id || null, 'waitlist_offer', { waitlist_id: next.id }, settings.waitlist_offer_minutes + 5)
      return next.id
    }
    const back = { status: 'waiting', offers_count: next.offers_count || 0 }
    if (!isFinalFailure(r.error)) {
      // The number is offline: nobody else would get it either. The cron tries this time again.
      await mine({ ...back, offer_expires_at: new Date(Date.now() + RETRY_MIN * 60_000).toISOString() }, 'offered')
      return null
    }
    await mine({ ...back, offer_expires_at: null }, 'offered')
  }
  return null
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

const slotOf = (w: WaitlistRow) => (w.service_id && w.offer_staff_id && w.offer_starts_at
  ? { serviceId: w.service_id, staffId: w.offer_staff_id, startsAt: w.offer_starts_at } : null)

/** Ends the WhatsApp question of this entry (not another one that came later). */
async function endOfferSession(db: DB, w: WaitlistRow) {
  const { data } = await db.from('appointment_wa_sessions').select('kind, state').eq('user_id', w.user_id).eq('phone', w.customer_phone).maybeSingle()
  const s = data as { kind: string; state: { waitlist_id?: string } } | null
  if (s?.kind === 'waitlist_offer' && s.state?.waitlist_id === w.id) await clearWaSession(db, w.user_id, w.customer_phone)
}

/**
 * Cron: unanswered offers go back to waiting and the slot moves on to the next
 * person; offers that could not be sent are tried again; people who waited for
 * a day that is over are taken off the list.
 */
export async function expireOffers(db: DB, loadSettingsFn: (userId: string) => Promise<Settings>, limit = 50): Promise<number> {
  const now = new Date().toISOString()
  const { data } = await db.from('appointment_waitlist').select('*').in('status', ['offered', 'waiting']).lt('offer_expires_at', now).order('offer_expires_at').limit(limit)
  let n = 0
  for (const w of (data || []) as WaitlistRow[]) {
    const retry = w.status === 'waiting'
    const upd = await db.from('appointment_waitlist').update({
      status: 'waiting', offer_expires_at: null, ...(retry ? { offer_starts_at: null } : {}), updated_at: now,
    }).eq('id', w.id).eq('status', w.status).select('id')
    if (!upd.data?.length) continue
    n++
    if (!retry) await endOfferSession(db, w).catch(() => {})
    const slot = slotOf(w)
    if (slot) await offerFreedSlot(db, await loadSettingsFn(w.user_id), slot).catch(e => console.error('[appointments] waitlist offer failed:', (e as Error)?.message))
  }
  // A day is over everywhere twelve hours after it ended in UTC.
  await db.from('appointment_waitlist').update({ status: 'expired', updated_at: now }).eq('status', 'waiting').lt('preferred_date', dateKeyIn(Date.now() - 12 * 3600_000, 'UTC'))
  return n
}

/** Takes somebody off the list. A time offered to them goes to the next person. */
export async function leaveWaitlist(db: DB, settings: Settings, entryId: string): Promise<boolean> {
  const { data } = await db.from('appointment_waitlist').select('*').eq('id', entryId).eq('user_id', settings.user_id).maybeSingle()
  const w = data as WaitlistRow | null
  if (!w) return false
  const upd = check(await db.from('appointment_waitlist').update({ status: 'removed', offer_expires_at: null, updated_at: new Date().toISOString() })
    .eq('id', w.id).in('status', ['waiting', 'offered']).select('id')) as unknown[]
  if (!upd?.length || w.status !== 'offered') return true
  await endOfferSession(db, w).catch(() => {})
  const slot = slotOf(w)
  if (slot) await offerFreedSlot(db, settings, slot).catch(e => console.error('[appointments] waitlist offer failed:', (e as Error)?.message))
  return true
}

/** Adds someone to the waitlist (dashboard, public page, WhatsApp). One open entry per person and service: joining again updates it. */
export async function joinWaitlist(db: DB, userId: string, p: { serviceId: string; staffId?: string | null; phone: string; name?: string | null; preferredDate?: string | null; notes?: string | null; contactId?: string | null }) {
  const wish = { staff_id: p.staffId || null, preferred_date: p.preferredDate || null }
  const { data: existing } = await db.from('appointment_waitlist').select('id').eq('user_id', userId).eq('service_id', p.serviceId)
    .in('customer_phone', storedForms(p.phone)).in('status', ['waiting', 'offered']).limit(1)
  if (existing?.length) {
    return check(await db.from('appointment_waitlist').update({
      ...wish, ...(p.name ? { customer_name: p.name } : {}), ...(p.notes ? { notes: p.notes } : {}), updated_at: new Date().toISOString(),
    }).eq('id', (existing[0] as { id: string }).id).select('id').single()) as { id: string }
  }
  return check(await db.from('appointment_waitlist').insert({
    user_id: userId, service_id: p.serviceId, ...wish, customer_phone: p.phone,
    customer_name: p.name || null, notes: p.notes || null, contact_id: p.contactId || null,
  }).select('id').single()) as { id: string }
}

/** Next days that have any slot for a service (used by the WhatsApp menu). `staffId` / `excludeAppointmentId`: moving an existing appointment. */
export async function nextOpenDays(db: DB, settings: Settings, serviceId: string, maxDays = 14, move?: { staffId?: string | null; excludeAppointmentId?: string }): Promise<{ date: string; count: number }[]> {
  // An appointment of a service that was switched off can still be moved.
  const services = await loadServices(db, settings.user_id, { activeOnly: !move })
  const service = services.find(s => s.id === serviceId)
  if (!service) return []
  const staff = await loadStaff(db, settings.user_id, { activeOnly: true })
  const from = dateKeyIn(Date.now(), settings.timezone)
  const days = await availableSlots(db, settings.user_id, settings, {
    service, staff, fromDate: from, days: Math.min(maxDays, settings.max_advance_days + 1),
    ...(move?.staffId ? { staffId: move.staffId } : {}), ...(move?.excludeAppointmentId ? { excludeAppointmentId: move.excludeAppointmentId } : {}),
  })
  return days.filter(d => d.slots.length).map(d => ({ date: d.date, count: d.slots.length }))
}

export { addDays }
