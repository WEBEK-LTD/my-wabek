// CRM scheduling — events and QR tickets (roadmap #77). Server-side.
//
// Public event page /e/<slug> → registration (free, or paid through the
// account's payment link) → the ticket QR is sent on WhatsApp (image + link
// to /e/t/<code>) → staff scan it at the door (/dashboard/events/<id>/check-in)
// → attendance report.
import { randomCode } from '@/lib/security'
import { hitRateLimit } from '@/lib/middleware'
import { typedPhone } from '@/lib/country-code'
import { storedForms } from '@/lib/integrations/util'
import { fmtMoney, fmtWhen, messageLang, pickInstance, publicUrl, sendCustomerImage, sendCustomerText, waText, type SendResult } from './messaging'
import { amountText, tellBusiness } from './notices'
import { closePayment, createPaymentLink, linkMinutes, paymentsConfigured } from './payments'
import { check, findOrCreateContact, markPaymentPaid, planAccess, tellOrphanPayment, tellPaymentDown, type DB, type Settings } from './server'

export interface EventRow {
  id: string; user_id: string; slug: string; title: string; description: string | null; venue: string | null
  cover_url: string | null; starts_at: string; ends_at: string | null; capacity: number | null; price: number
  currency: string; is_published: boolean; registration_open: boolean; created_at: string; updated_at: string
}
export interface RegistrationRow {
  id: string; user_id: string; event_id: string; contact_id: string | null; name: string; phone: string; email: string | null
  ticket_code: string; status: 'pending_payment' | 'registered' | 'checked_in' | 'cancelled'; payment_id: string | null
  hold_expires_at: string | null; checked_in_at: string | null; checked_in_by: string | null; ticket_sent_at: string | null; created_at: string
  cancel_reason?: string | null
}

export const ticketPageUrl = (code: string) => publicUrl(`/e/t/${code}`)
export const ticketQrUrl = (code: string) => publicUrl(`/api/public/events/qr/${code}`)
export const eventPageUrl = (slug: string) => publicUrl(`/e/${slug}`)

/** Ticket code from whatever the scanner read: a ticket URL or the bare code. */
export function codeFromScan(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  const m = /\/e\/t\/([A-Z0-9]{8,20})(?:[/?#]|$)/i.exec(s) || /^([A-Z0-9]{8,20})$/i.exec(s)
  return m ? m[1].toUpperCase() : null
}

export async function seatsTaken(db: DB, eventId: string): Promise<number> {
  const { count } = await db.from('event_registrations').select('id', { count: 'exact', head: true })
    .eq('event_id', eventId).in('status', ['pending_payment', 'registered', 'checked_in'])
  return count || 0
}

export type RegisterResult =
  /** `already`: the number was registered before; its ticket or payment link went out again on WhatsApp. */
  | { ok: true; registration: RegistrationRow; payUrl?: string; already?: boolean; notified?: SendResult }
  | { ok: false; code: 'closed' | 'full' | 'invalid_phone' | 'payment_failed' | 'payments_unavailable'; error: string }

/** How often a number gets its ticket again from the public page (anybody can type any number there). */
const RESEND_PER_HOUR = 2

const activeByPhone = async (db: DB, eventId: string, phone: string): Promise<RegistrationRow | null> => {
  const rows = check(await db.from('event_registrations').select('*').eq('event_id', eventId).in('phone', storedForms(phone)).neq('status', 'cancelled').limit(1)) as RegistrationRow[]
  return rows?.[0] || null
}

const paymentUrl = async (db: DB, reg: RegistrationRow): Promise<string | null> => {
  if (reg.status !== 'pending_payment' || !reg.payment_id) return null
  const { data } = await db.from('appointment_payments').select('url, status').eq('id', reg.payment_id).maybeSingle()
  const p = data as { url: string | null; status: string } | null
  return p?.status === 'pending' ? p.url : null
}

async function sendPaymentLink(db: DB, settings: Settings, ev: EventRow, reg: RegistrationRow, url: string): Promise<SendResult> {
  const lang = await messageLang(db, ev.user_id, settings.message_language)
  return sendCustomerText({
    db, userId: ev.user_id, instance: await pickInstance(db, ev.user_id, settings.instance_id), phone: reg.phone, contactId: reg.contact_id,
    text: waText(lang, 'event_pending', { event: ev.title, minutes: linkMinutes(settings.hold_minutes), pay: url }),
    messageKind: { kind: 'events_payment', params: [reg.name || '-', ev.title, fmtMoney(Number(ev.price) || 0, ev.currency, lang), url] },
  })
}

/** Sends the ticket again, or the payment link of a ticket that is not paid yet. */
export async function resend(db: DB, settings: Settings, ev: EventRow, reg: RegistrationRow): Promise<SendResult> {
  if (reg.status !== 'pending_payment') return sendTicket(db, settings, ev, reg)
  const url = await paymentUrl(db, reg)
  return url ? sendPaymentLink(db, settings, ev, reg, url) : { ok: false, error: 'no_payment_link' }
}

export async function registerForEvent(db: DB, settings: Settings, ev: EventRow, p: {
  name: string; phone: string; email?: string | null; notify?: boolean
  /** Added in the dashboard: also after registration closed. */
  staff?: boolean
  /** Staff: a free ticket. Somebody who has not paid yet gets their ticket and the open payment ends. */
  skipPayment?: boolean
  /** Staff: also when the event is full. */
  overCapacity?: boolean
}): Promise<RegisterResult> {
  const phone = await typedPhone(db, ev.user_id, p.phone)
  if (!phone) return { ok: false, code: 'invalid_phone', error: 'A valid WhatsApp number with the country code is required' }
  if (!p.staff && (!ev.registration_open || Date.parse(ev.ends_at || ev.starts_at) < Date.now())) return { ok: false, code: 'closed', error: 'Registration is closed' }

  const again = async (r: RegistrationRow): Promise<RegisterResult> => {
    if (p.staff && p.skipPayment && r.status === 'pending_payment') return freeTicket(db, settings, ev, r, p.notify !== false)
    const may = p.notify !== false && (p.staff || await hitRateLimit(`event-resend:${ev.id}:${phone}`, RESEND_PER_HOUR, 3600))
    return { ok: true, registration: r, already: true, notified: may ? await resend(db, settings, ev, r) : undefined, payUrl: (p.staff && await paymentUrl(db, r)) || undefined }
  }
  const existing = await activeByPhone(db, ev.id, phone)
  if (existing) return again(existing)
  const full: RegisterResult = { ok: false, code: 'full', error: 'This event is full' }
  if (ev.capacity && !p.overCapacity && (await seatsTaken(db, ev.id)) >= ev.capacity) return full

  const paid = Number(ev.price) > 0 && !p.skipPayment
  if (paid) {
    const access = await planAccess(ev.user_id)
    if (!access.deposits || !(await paymentsConfigured(db, ev.user_id, settings))) return { ok: false, code: 'payments_unavailable', error: 'Online payment is not available for this event' }
  }
  const contactId = await findOrCreateContact(db, ev.user_id, phone, p.name, p.email || null, { source: 'form', source_detail: { form: 'event' } })
  let reg: RegistrationRow | null = null
  for (let i = 0; i < 3 && !reg; i++) {
    // Counted and added in one step, so two people cannot get the last place.
    const r = await db.rpc('event_register', {
      p_event: ev.id, p_over: p.overCapacity === true,
      p_row: {
        contact_id: contactId, name: p.name.slice(0, 120), phone, email: p.email || null, ticket_code: randomCode(12),
        status: paid ? 'pending_payment' : 'registered',
        hold_expires_at: paid ? new Date(Date.now() + linkMinutes(settings.hold_minutes) * 60_000).toISOString() : null,
      },
    })
    if (!r.error) {
      reg = ((r.data || []) as RegistrationRow[])[0] || null
      if (!reg) return full
    } else if ((r.error as { code?: string }).code !== '23505') check(r as { data: unknown; error: unknown })
    else {
      const twin = await activeByPhone(db, ev.id, phone) // the same form sent twice
      if (twin) return again(twin)
    }
  }
  if (!reg) throw new Error('registration failed')

  if (paid) {
    try {
      const link = await createPaymentLink(db, settings, {
        userId: ev.user_id, kind: 'event_ticket', refId: reg.id, amount: Number(ev.price), currency: ev.currency,
        description: ev.title, customerEmail: p.email || null,
        successUrl: `${ticketPageUrl(reg.ticket_code)}?paid=1`, cancelUrl: eventPageUrl(ev.slug), holdMinutes: settings.hold_minutes,
      })
      check(await db.from('event_registrations').update({ payment_id: link.paymentId, hold_expires_at: link.expiresAt }).eq('id', reg.id).select('id'))
      reg = { ...reg, payment_id: link.paymentId, hold_expires_at: link.expiresAt }
      const notified = p.notify !== false ? await sendPaymentLink(db, settings, ev, reg, link.url) : undefined
      return { ok: true, registration: reg, payUrl: link.url, notified }
    } catch (e) {
      console.error('[events] payment link failed:', (e as Error)?.message)
      await db.from('event_registrations').delete().eq('id', reg.id)
      if (!p.staff) await tellPaymentDown(db, ev.user_id)
      return { ok: false, code: 'payment_failed', error: 'The payment link could not be created' }
    }
  }
  return { ok: true, registration: reg, notified: p.notify !== false ? await sendTicket(db, settings, ev, reg) : undefined }
}

const byId = async (db: DB, id: string) => check(await db.from('event_registrations').select('*').eq('id', id).maybeSingle()) as RegistrationRow | null

/** A complimentary ticket for somebody who has not paid yet. */
async function freeTicket(db: DB, settings: Settings, ev: EventRow, r: RegistrationRow, notify: boolean): Promise<RegisterResult> {
  if ((await closePayment(db, settings, r.payment_id)) === 'paid') {
    await markPaymentPaid(db, r.payment_id as string) // they were faster: the ticket went out with the payment
    return { ok: true, registration: (await byId(db, r.id)) || r, already: true, notified: { ok: true } }
  }
  const upd = check(await db.from('event_registrations').update({ status: 'registered', hold_expires_at: null }).eq('id', r.id).eq('status', 'pending_payment').select('*').maybeSingle()) as RegistrationRow | null
  if (!upd) return { ok: true, registration: (await byId(db, r.id)) || r, already: true }
  return { ok: true, registration: upd, notified: notify ? await sendTicket(db, settings, ev, upd) : undefined }
}

/** QR image + caption on WhatsApp (falls back to the text with the ticket link). */
export async function sendTicket(db: DB, settings: Settings, ev: EventRow, reg: RegistrationRow): Promise<SendResult> {
  const lang = await messageLang(db, ev.user_id, settings.message_language)
  const when = fmtWhen(ev.starts_at, settings.timezone, lang)
  const link = ticketPageUrl(reg.ticket_code)
  const caption = waText(lang, 'event_ticket', { event: ev.title, when, venue: ev.venue || settings.address || '', link })
  const r = await sendCustomerImage({
    db, userId: ev.user_id, instance: await pickInstance(db, ev.user_id, settings.instance_id), phone: reg.phone, imageUrl: ticketQrUrl(reg.ticket_code), caption, contactId: reg.contact_id,
    messageKind: { kind: 'events_ticket', params: [reg.name || '-', ev.title, when, link] },
  })
  if (r.ok) await db.from('event_registrations').update({ ticket_sent_at: new Date().toISOString() }).eq('id', reg.id)
  return r
}

/**
 * Cancels a registration once and closes its payment page. `unpaid` = released
 * because nobody paid in time: when the customer paid at the last moment the
 * ticket stands.
 */
export async function cancelRegistration(db: DB, settings: Settings, r: RegistrationRow, by: 'staff' | 'unpaid'): Promise<RegistrationRow> {
  let paidNow = false
  if (r.status === 'pending_payment' && (await closePayment(db, settings, r.payment_id)) === 'paid') {
    await markPaymentPaid(db, r.payment_id as string, { quiet: by === 'staff' })
    if (by === 'unpaid') return (await byId(db, r.id)) || r
    paidNow = true
  }
  let q = db.from('event_registrations').update({ status: 'cancelled', hold_expires_at: null, cancel_reason: by }).eq('id', r.id)
  q = by === 'unpaid' ? q.eq('status', 'pending_payment') : q.neq('status', 'cancelled')
  const done = check(await q.select('*').maybeSingle()) as RegistrationRow | null
  if (done && paidNow) {
    // Cancelled while they were paying: nobody has heard about this money yet.
    const { data: p } = await db.from('appointment_payments').select('amount, currency').eq('id', r.payment_id as string).maybeSingle()
    const { data: ev } = await db.from('crm_events').select('id, user_id, title').eq('id', r.event_id).maybeSingle()
    if (p && ev) await tellTicketRefund(db, ev as EventRow, done, p as { amount: number; currency: string })
  }
  return done || (await byId(db, r.id)) || r
}

const tellTicketRefund = (db: DB, ev: Pick<EventRow, 'id' | 'user_id' | 'title'>, reg: RegistrationRow, p: { amount: number; currency: string }) => {
  const name = reg.name || `+${reg.phone}`, amount = amountText(p.amount, p.currency)
  return tellBusiness(db, ev.user_id, {
    code: 'events_refund_due', params: { name, amount, event: ev.title }, link: `/dashboard/events/${ev.id}`,
    title: `${name} paid for a cancelled ticket`, body: `“${ev.title}”: refund ${amount} in Stripe, then mark it as refunded in the list of registrations.`,
  })
}

interface TicketPayment { id: string; user_id: string; ref_id: string; amount: number; currency: string }

/** The money for a ticket arrived (called once per payment by markPaymentPaid). */
export async function onTicketPaid(db: DB, settings: Settings, p: TicketPayment, quiet = false): Promise<void> {
  const reg = await byId(db, p.ref_id)
  if (!reg) return tellOrphanPayment(db, p)
  const ev = check(await db.from('crm_events').select('*').eq('id', reg.event_id).maybeSingle()) as EventRow | null
  if (!ev) return tellOrphanPayment(db, p)

  const give = async (r: RegistrationRow): Promise<boolean> => {
    const upd = await db.from('event_registrations').update({ status: 'registered', payment_id: p.id, hold_expires_at: null, cancel_reason: null })
      .eq('id', r.id).eq('status', r.status).select('*').maybeSingle()
    if ((upd.error as { code?: string } | null)?.code === '23505') return false
    const row = check(upd) as RegistrationRow | null
    if (!row) return false
    if (!quiet) await sendTicket(db, settings, ev, row)
    return true
  }
  const refund = async () => {
    await db.from('event_registrations').update({ payment_id: p.id }).eq('id', reg.id).eq('status', 'cancelled')
    await tellTicketRefund(db, ev, reg, p)
  }

  if (reg.status === 'registered' || reg.status === 'checked_in') return
  if (reg.status === 'pending_payment' && await give(reg)) return
  const now = (await byId(db, reg.id)) || reg
  if (now.status !== 'cancelled') return
  // Cancelled by the business, or the event is over: the money goes back.
  if (now.cancel_reason !== 'unpaid' || Date.parse(ev.ends_at || ev.starts_at) < Date.now()) return refund()
  // They registered again in the meantime: this payment is for that ticket.
  const newer = await activeByPhone(db, ev.id, reg.phone)
  if (newer) {
    if (newer.status !== 'pending_payment') return refund()
    if ((await closePayment(db, settings, newer.payment_id)) === 'paid') { // they paid twice
      await markPaymentPaid(db, newer.payment_id as string)
      return refund()
    }
    if (!(await give(newer))) return refund()
    await db.from('appointment_payments').update({ ref_id: newer.id }).eq('id', p.id)
    return
  }
  // The place was free when they started to pay: it stays theirs, even as one more than planned.
  if (!(await give(now))) return refund()
  if (ev.capacity && (await seatsTaken(db, ev.id)) > ev.capacity) {
    const name = reg.name || `+${reg.phone}`
    await tellBusiness(db, ev.user_id, {
      code: 'events_over_capacity', params: { name, event: ev.title }, link: `/dashboard/events/${ev.id}`,
      title: `“${ev.title}” has one person more than planned`, body: `${name} paid just after their place was given to somebody else. They have a ticket.`,
    })
  }
}

export type CheckInResult =
  | { result: 'checked_in' | 'already'; registration: RegistrationRow }
  | { result: 'not_found' | 'other_event' | 'cancelled' | 'unpaid'; registration?: RegistrationRow }

export async function checkIn(db: DB, userId: string, eventId: string, rawCode: unknown, by: string | null): Promise<CheckInResult> {
  const code = codeFromScan(rawCode)
  if (!code) return { result: 'not_found' }
  const { data } = await db.from('event_registrations').select('*').eq('user_id', userId).eq('ticket_code', code).maybeSingle()
  const reg = data as RegistrationRow | null
  if (!reg) return { result: 'not_found' }
  if (reg.event_id !== eventId) return { result: 'other_event', registration: reg }
  if (reg.status === 'cancelled') return { result: 'cancelled', registration: reg }
  if (reg.status === 'pending_payment') return { result: 'unpaid', registration: reg }
  if (reg.status === 'checked_in') return { result: 'already', registration: reg }
  const upd = await db.from('event_registrations').update({ status: 'checked_in', checked_in_at: new Date().toISOString(), checked_in_by: by }).eq('id', reg.id).eq('status', 'registered').select('*').maybeSingle()
  // Somebody else changed it in the same moment: say what it is now.
  if (!upd.data) {
    const { data: now } = await db.from('event_registrations').select('*').eq('id', reg.id).maybeSingle()
    const row = (now as RegistrationRow | null) || reg
    return { result: row.status === 'cancelled' ? 'cancelled' : 'already', registration: row }
  }
  return { result: 'checked_in', registration: upd.data as RegistrationRow }
}

export type RegistrationCounts = Partial<Record<RegistrationRow['status'], number>>

/** Registrations per event and status (counted in the database: a list ends at 1000 rows). */
export async function registrationCounts(db: DB, eventIds: string[]): Promise<Map<string, RegistrationCounts>> {
  const out = new Map<string, RegistrationCounts>(eventIds.map(id => [id, {}]))
  if (!eventIds.length) return out
  const rows = check(await db.rpc('event_registration_counts', { p_events: eventIds })) as { event_id: string; status: RegistrationRow['status']; n: number }[]
  for (const r of rows || []) out.get(r.event_id)![r.status] = Number(r.n)
  return out
}

export function attendance(c: RegistrationCounts) {
  const checked = c.checked_in || 0
  const registered = (c.registered || 0) + checked
  return {
    registered, checked_in: checked, pending_payment: c.pending_payment || 0, cancelled: c.cancelled || 0,
    rate: registered ? Math.round((checked / registered) * 100) : 0,
  }
}
