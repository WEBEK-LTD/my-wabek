// CRM scheduling — events and QR tickets (roadmap #77). Server-side.
//
// Public event page /e/<slug> → registration (free, or paid through the
// account's payment link) → the ticket QR is sent on WhatsApp (image + link
// to /e/t/<code>) → staff scan it at the door (/dashboard/events/<id>/check-in)
// → attendance report.
import { randomCode } from '@/lib/security'
import { cleanPhone } from './core'
import { fmtWhen, messageLang, pickInstance, publicUrl, sendCustomerImage, sendCustomerText, waText } from './messaging'
import { createPaymentLink, paymentsConfigured } from './payments'
import { check, findOrCreateContact, planAccess, type DB, type Settings } from './server'

export interface EventRow {
  id: string; user_id: string; slug: string; title: string; description: string | null; venue: string | null
  cover_url: string | null; starts_at: string; ends_at: string | null; capacity: number | null; price: number
  currency: string; is_published: boolean; registration_open: boolean; created_at: string; updated_at: string
}
export interface RegistrationRow {
  id: string; user_id: string; event_id: string; contact_id: string | null; name: string; phone: string; email: string | null
  ticket_code: string; status: 'pending_payment' | 'registered' | 'checked_in' | 'cancelled'; payment_id: string | null
  hold_expires_at: string | null; checked_in_at: string | null; checked_in_by: string | null; ticket_sent_at: string | null; created_at: string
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
  | { ok: true; registration: RegistrationRow; payUrl?: string }
  | { ok: false; code: 'closed' | 'full' | 'invalid_phone' | 'payment_failed' | 'payments_unavailable'; error: string }

export async function registerForEvent(db: DB, settings: Settings, ev: EventRow, p: { name: string; phone: string; email?: string | null; notify?: boolean; skipPayment?: boolean }): Promise<RegisterResult> {
  const phone = cleanPhone(p.phone)
  if (phone.length < 7 || phone.length > 15) return { ok: false, code: 'invalid_phone', error: 'A valid WhatsApp number is required' }
  if (!ev.registration_open || Date.parse(ev.ends_at || ev.starts_at) < Date.now()) return { ok: false, code: 'closed', error: 'Registration is closed' }

  // Already registered with this number → the same ticket (sent again).
  const { data: existing } = await db.from('event_registrations').select('*').eq('event_id', ev.id).eq('phone', phone).neq('status', 'cancelled').limit(1)
  if (existing?.length) {
    const r = existing[0] as RegistrationRow
    if (r.status !== 'pending_payment' && p.notify !== false) await sendTicket(db, settings, ev, r)
    return { ok: true, registration: r }
  }
  if (ev.capacity && (await seatsTaken(db, ev.id)) >= ev.capacity) return { ok: false, code: 'full', error: 'This event is full' }

  const paid = Number(ev.price) > 0 && !p.skipPayment
  if (paid) {
    const access = await planAccess(ev.user_id)
    if (!access.deposits || !(await paymentsConfigured(db, ev.user_id, settings))) return { ok: false, code: 'payments_unavailable', error: 'Online payment is not available for this event' }
  }
  const contactId = await findOrCreateContact(db, ev.user_id, phone, p.name, p.email || null)
  let reg: RegistrationRow | null = null
  for (let i = 0; i < 3 && !reg; i++) {
    const r = await db.from('event_registrations').insert({
      user_id: ev.user_id, event_id: ev.id, contact_id: contactId, name: p.name.slice(0, 120), phone, email: p.email || null,
      ticket_code: randomCode(12), status: paid ? 'pending_payment' : 'registered',
      hold_expires_at: paid ? new Date(Date.now() + settings.hold_minutes * 60_000).toISOString() : null,
    }).select('*').single()
    if (!r.error) reg = r.data as RegistrationRow
    else if ((r.error as { code?: string }).code !== '23505') check(r as { data: unknown; error: unknown })
  }
  if (!reg) throw new Error('registration failed')

  if (paid) {
    try {
      const link = await createPaymentLink(db, settings, {
        userId: ev.user_id, kind: 'event_ticket', refId: reg.id, amount: Number(ev.price), currency: ev.currency,
        description: ev.title, customerEmail: p.email || null,
        successUrl: `${ticketPageUrl(reg.ticket_code)}?paid=1`, cancelUrl: eventPageUrl(ev.slug), holdMinutes: settings.hold_minutes,
      })
      await db.from('event_registrations').update({ payment_id: link.paymentId, hold_expires_at: link.expiresAt }).eq('id', reg.id)
      if (p.notify !== false) {
        const lang = await messageLang(db, ev.user_id, settings.message_language)
        await sendCustomerText({ db, userId: ev.user_id, instance: await pickInstance(db, ev.user_id, settings.instance_id), phone, contactId, text: waText(lang, 'event_pending', { event: ev.title, minutes: settings.hold_minutes, pay: link.url }) })
      }
      return { ok: true, registration: { ...reg, payment_id: link.paymentId }, payUrl: link.url }
    } catch (e) {
      console.error('[events] payment link failed:', (e as Error)?.message)
      await db.from('event_registrations').delete().eq('id', reg.id)
      return { ok: false, code: 'payment_failed', error: 'The payment link could not be created' }
    }
  }
  if (p.notify !== false) await sendTicket(db, settings, ev, reg)
  return { ok: true, registration: reg }
}

/** QR image + caption on WhatsApp (falls back to the text with the ticket link). */
export async function sendTicket(db: DB, settings: Settings, ev: EventRow, reg: RegistrationRow): Promise<boolean> {
  const lang = await messageLang(db, ev.user_id, settings.message_language)
  const caption = waText(lang, 'event_ticket', {
    event: ev.title, when: fmtWhen(ev.starts_at, settings.timezone, lang), venue: ev.venue || settings.address || '', link: ticketPageUrl(reg.ticket_code),
  })
  const r = await sendCustomerImage({ db, userId: ev.user_id, instance: await pickInstance(db, ev.user_id, settings.instance_id), phone: reg.phone, imageUrl: ticketQrUrl(reg.ticket_code), caption, contactId: reg.contact_id })
  if (r.ok) await db.from('event_registrations').update({ ticket_sent_at: new Date().toISOString() }).eq('id', reg.id)
  return r.ok
}

export async function onTicketPaid(db: DB, settings: Settings, registrationId: string): Promise<void> {
  const { data } = await db.from('event_registrations').select('*').eq('id', registrationId).maybeSingle()
  const reg = data as RegistrationRow | null
  if (!reg || reg.status === 'registered' || reg.status === 'checked_in') return
  const upd = await db.from('event_registrations').update({ status: 'registered', hold_expires_at: null }).eq('id', reg.id).select('*').single()
  const { data: ev } = await db.from('crm_events').select('*').eq('id', reg.event_id).maybeSingle()
  if (upd.data && ev) await sendTicket(db, settings, ev as EventRow, upd.data as RegistrationRow)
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
  if (!upd.data) return { result: 'already', registration: reg }
  return { result: 'checked_in', registration: upd.data as RegistrationRow }
}

export function attendance(regs: RegistrationRow[]) {
  const active = regs.filter(r => r.status !== 'cancelled')
  const checked = active.filter(r => r.status === 'checked_in')
  const registered = active.filter(r => r.status !== 'pending_payment')
  return {
    registered: registered.length, checked_in: checked.length, pending_payment: active.length - registered.length,
    cancelled: regs.length - active.length, rate: registered.length ? Math.round((checked.length / registered.length) * 100) : 0,
  }
}
