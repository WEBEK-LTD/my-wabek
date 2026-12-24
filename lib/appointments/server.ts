// CRM scheduling — server-side data access and booking rules.
// Every query is scoped to the account owner (user_id). Pure rules live in
// ./core.ts; WhatsApp texts in ./messaging.ts; payments in ./payments.ts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow, checkPlanLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import {
  ACTIVE_STATUSES, computeSlots, dateKeyIn, addDays, depositFor, isFree, noShowRisk, riskLevel, withBreaks, withinWorkingHours,
  sanitizeWorkingHours, slugify, SLUG_RE, splitKeywords, validTz, cleanPhone, type Breaks, type Busy, type WorkingHours,
} from './core'
import {
  fmtWhen, fmtMoney, messageLang, pickInstance, publicUrl, sendCustomerText, waText, type Lang, type Instance, type SendResult,
} from './messaging'
import { closePayment, createPaymentLink, linkMinutes, paymentsConfigured } from './payments'
import { pushToGoogle, removeFromGoogle } from './google'
import { amountText, tellBusiness } from './notices'
import { newContact } from '../outgoing-webhooks'
import { typedPhone } from '../country-code'
import { normalizePhone, phoneProblem, storedForms } from '../integrations/util'
import { selectAll } from '../reports/server'
import type { KindMessage } from '../wa-message-kinds'
import type { ContactSource } from '../crm/core'

export type DB = ReturnType<typeof supabaseAdmin>

// ── Errors ────────────────────────────────────────────────────────────────────

export class NotMigrated extends Error { constructor() { super('not_migrated') } }

/** Throws NotMigrated for a missing table/column, rethrows other DB errors. */
export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Scheduling is not set up on this server yet', code: 'not_migrated' })
  console.error('[appointments] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

// ── Plan access ───────────────────────────────────────────────────────────────

export interface Access {
  appointments: boolean; deposits: boolean; queue: boolean; events: boolean; google: boolean
  maxStaff: number; maxQueueLines: number; maxEventsMonth: number
}
export type Feature = 'appointments' | 'queue' | 'events'

const num = (v: unknown, d: number) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d }

/** Plan flags (migration 170). No Free plan configured at all → not limited (like checkPlanFeature). */
export async function planAccess(userId: string): Promise<Access> {
  const plan = await getUserPlanOrThrow(userId)
  if (!plan) return { appointments: true, deposits: true, queue: true, events: true, google: true, maxStaff: -1, maxQueueLines: -1, maxEventsMonth: -1 }
  const on = (k: string) => plan[k] === true
  return {
    appointments: on('allow_appointments'),
    deposits: on('allow_appointments') && on('allow_booking_deposits'),
    queue: on('allow_queue'),
    events: on('allow_events'),
    google: on('allow_appointments') && on('allow_google_calendar_sync'),
    maxStaff: num(plan.max_booking_staff, 0),
    maxQueueLines: num(plan.max_queue_lines, 0),
    maxEventsMonth: num(plan.max_events_month, 0),
  }
}

/** -1 = unlimited; 0 = none. */
export const underLimit = (limit: number, current: number) => limit < 0 || current < limit

export interface Ctx { user: JWTPayload; db: DB; access: Access; userId: string }

/**
 * requireMemberAccess('appointments') + the plan flag for `feature`.
 * Writes the 401/403 response itself and returns null when refused.
 */
export async function requireScheduling(req: NextApiRequest, res: NextApiResponse, feature: Feature, opts: { write?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'appointments', opts)
  if (!user) return null
  let access: Access
  try {
    access = await planAccess(user.userId)
  } catch (e) {
    console.error('[appointments] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  if (!access[feature]) {
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: `allow_${feature}`, upgrade_required: true })
    return null
  }
  return { user, db: supabaseAdmin(), access, userId: user.userId }
}

// ── Settings ──────────────────────────────────────────────────────────────────

export interface Settings {
  user_id: string
  slug: string | null
  booking_enabled: boolean
  business_name: string | null
  logo_url: string | null
  brand_color: string
  intro: string | null
  address: string | null
  timezone: string
  currency: string
  slot_interval_min: number
  min_notice_min: number
  max_advance_days: number
  instance_id: string | null
  wa_booking_enabled: boolean
  wa_keywords: string[]
  reminder_offsets_min: number[]
  reminder_ask_confirm: boolean
  allow_customer_cancel: boolean
  cancel_notice_min: number
  deposit_required: boolean
  deposit_type: 'fixed' | 'percent'
  deposit_value: number
  hold_minutes: number
  stripe_secret_key: string | null
  stripe_webhook_secret: string | null
  stripe_webhook_token: string | null
  stripe_key_last4: string | null
  no_show_protection: boolean
  no_show_threshold: number
  no_show_action: 'confirm' | 'deposit'
  waitlist_enabled: boolean
  waitlist_offer_minutes: number
  message_language: string | null
  wa_template_name: string | null
  wa_template_lang: string | null
}

export const SETTINGS_DEFAULTS: Omit<Settings, 'user_id'> = {
  slug: null, booking_enabled: true, business_name: null, logo_url: null, brand_color: '#12B5BE', intro: null, address: null,
  timezone: 'UTC', currency: 'USD', slot_interval_min: 15, min_notice_min: 60, max_advance_days: 60, instance_id: null,
  wa_booking_enabled: true, wa_keywords: ['book', 'booking', 'appointment', 'حجز', 'موعد', 'rdv', 'réserver', 'randevu'],
  reminder_offsets_min: [1440, 120], reminder_ask_confirm: true, allow_customer_cancel: true, cancel_notice_min: 120,
  deposit_required: false, deposit_type: 'fixed', deposit_value: 0, hold_minutes: 30,
  stripe_secret_key: null, stripe_webhook_secret: null, stripe_webhook_token: null, stripe_key_last4: null,
  no_show_protection: true, no_show_threshold: 60, no_show_action: 'confirm',
  waitlist_enabled: true, waitlist_offer_minutes: 30, message_language: null, wa_template_name: null, wa_template_lang: 'en',
}

export function withDefaults(userId: string, row: Partial<Settings> | null): Settings {
  const s = { ...SETTINGS_DEFAULTS, ...(row || {}), user_id: userId } as Settings
  s.deposit_value = Number(s.deposit_value) || 0
  s.wa_keywords = splitKeywords(s.wa_keywords) // older lists hold "a، b" as one keyword
  if (!validTz(s.timezone)) s.timezone = 'UTC'
  return s
}

export async function loadSettings(db: DB, userId: string): Promise<Settings> {
  const row = check(await db.from('appointment_settings').select('*').eq('user_id', userId).maybeSingle())
  return withDefaults(userId, row as Partial<Settings> | null)
}

/**
 * Settings row, created on first use with a unique public slug. `browserTz` =
 * the zone of the person opening the page, for accounts that never set one
 * (users.timezone starts as UTC).
 */
export async function ensureSettings(db: DB, userId: string, browserTz?: unknown): Promise<Settings> {
  const existing = check(await db.from('appointment_settings').select('*').eq('user_id', userId).maybeSingle())
  if (existing && (existing as Settings).slug) return withDefaults(userId, existing as Settings)
  const o = (check(await db.from('users').select('name, company, timezone').eq('id', userId).maybeSingle()) || {}) as { name?: string; company?: string; timezone?: string }
  const base = slugify(o.company || o.name || '') || 'book'
  let slug = SLUG_RE.test(base) ? base : `book-${randomBytes(3).toString('hex')}`
  for (let i = 0; i < 5; i++) {
    const { data: taken } = await db.from('appointment_settings').select('user_id').eq('slug', slug).maybeSingle()
    if (!taken || (taken as { user_id: string }).user_id === userId) break
    slug = `${base.slice(0, 32)}-${randomBytes(2).toString('hex')}`
  }
  const zone = validTz(o.timezone) && o.timezone !== 'UTC' ? o.timezone : validTz(browserTz) ? browserTz : 'UTC'
  const patch = { user_id: userId, slug, business_name: o.company || o.name || null, timezone: zone }
  const row = check(await db.from('appointment_settings').upsert(existing ? { ...existing, slug } : patch, { onConflict: 'user_id' }).select('*').single())
  return withDefaults(userId, row as Settings)
}

/** Settings as sent to the dashboard: secrets never leave the server. */
export function publicSettings(s: Settings) {
  const { stripe_secret_key, stripe_webhook_secret, ...rest } = s
  return { ...rest, stripe_configured: !!stripe_secret_key, stripe_webhook_configured: !!stripe_webhook_secret }
}

// ── Rows ──────────────────────────────────────────────────────────────────────

export interface StaffRow {
  id: string; user_id: string; name: string; email: string | null; phone: string | null; color: string
  is_active: boolean; working_hours: WorkingHours; sort_order: number; member_user_id: string | null
  google_refresh_token?: string | null; google_email?: string | null; google_calendar_id?: string | null
  google_synced_at?: string | null; google_sync_error?: string | null
}
export interface ServiceRow {
  id: string; user_id: string; name: string; description: string | null; duration_min: number; price: number
  buffer_before_min: number; buffer_after_min: number; color: string; deposit_override: number | null
  is_public: boolean; is_active: boolean; sort_order: number
}
export interface AppointmentRow {
  id: string; user_id: string; service_id: string | null; staff_id: string | null; contact_id: string | null
  customer_name: string | null; customer_phone: string | null; customer_email: string | null
  starts_at: string; ends_at: string; status: string; source: string; notes: string | null
  price: number; currency: string; deposit_amount: number; deposit_status: string; payment_id: string | null
  hold_expires_at: string | null; customer_confirmed_at: string | null; reminders_sent: number[]
  risk_score: number; cancelled_at: string | null; cancel_reason: string | null; manage_token: string
  google_event_id: string | null; created_by: string | null; created_at: string; updated_at: string
  moved_at?: string | null; reminder_retry_at?: string | null; reminder_error?: string | null; reminder_asked_at?: string | null
}

export const staffPublic = (s: StaffRow) => {
  const { google_refresh_token, ...rest } = s
  return { ...rest, google_connected: !!google_refresh_token }
}

export async function loadStaff(db: DB, userId: string, opts: { activeOnly?: boolean } = {}): Promise<StaffRow[]> {
  let q = db.from('appointment_staff').select('*').eq('user_id', userId)
  if (opts.activeOnly) q = q.eq('is_active', true)
  const rows = check(await q.order('sort_order').order('created_at')) as StaffRow[]
  return (rows || []).map(r => ({ ...r, working_hours: sanitizeWorkingHours(r.working_hours) }))
}

export async function loadServices(db: DB, userId: string, opts: { activeOnly?: boolean; publicOnly?: boolean } = {}): Promise<(ServiceRow & { staff_ids: string[] })[]> {
  let q = db.from('appointment_services').select('*').eq('user_id', userId)
  if (opts.activeOnly) q = q.eq('is_active', true)
  if (opts.publicOnly) q = q.eq('is_public', true)
  const rows = (check(await q.order('sort_order').order('created_at')) || []) as ServiceRow[]
  const links = (check(await db.from('appointment_service_staff').select('service_id, staff_id').eq('user_id', userId)) || []) as { service_id: string; staff_id: string }[]
  return rows.map(r => ({ ...r, price: Number(r.price) || 0, deposit_override: r.deposit_override === null ? null : Number(r.deposit_override), staff_ids: links.filter(l => l.service_id === r.id).map(l => l.staff_id) }))
}

/** Active staff who perform a service (no links = every active staff member). */
export function staffForService(service: { staff_ids: string[] }, staff: StaffRow[]): StaffRow[] {
  const active = staff.filter(s => s.is_active)
  return service.staff_ids.length ? active.filter(s => service.staff_ids.includes(s.id)) : active
}

// ── Availability ──────────────────────────────────────────────────────────────

/** Taken times per staff member in [from, to): active appointments with their breaks + time off (own and business-wide). */
export async function busyFor(db: DB, userId: string, staffIds: string[], from: number, to: number, excludeAppointmentId?: string): Promise<Map<string, Busy[]>> {
  const out = new Map<string, Busy[]>(staffIds.map(id => [id, []]))
  if (!staffIds.length) return out
  const fromIso = new Date(from - 24 * 3600_000).toISOString()
  const toIso = new Date(to + 24 * 3600_000).toISOString()
  const appts = await selectAll<{ id: string; staff_id: string; starts_at: string; ends_at: string; service: Breaks | null }>(
    db.from('appointments').select('id, staff_id, starts_at, ends_at, service:appointment_services(buffer_before_min, buffer_after_min)')
      .eq('user_id', userId).in('staff_id', staffIds).in('status', ACTIVE_STATUSES as unknown as string[])
      .lt('starts_at', toIso).gt('ends_at', fromIso).order('id'))
  for (const a of appts) {
    if (a.id === excludeAppointmentId) continue
    out.get(a.staff_id)?.push(withBreaks({ start: Date.parse(a.starts_at), end: Date.parse(a.ends_at) }, a.service))
  }
  const off = await selectAll<{ staff_id: string | null; starts_at: string; ends_at: string }>(
    db.from('appointment_time_off').select('staff_id, starts_at, ends_at')
      .eq('user_id', userId).lt('starts_at', toIso).gt('ends_at', fromIso).order('id'))
  for (const o of off) {
    const iv = { start: Date.parse(o.starts_at), end: Date.parse(o.ends_at) }
    if (o.staff_id) out.get(o.staff_id)?.push(iv)
    else out.forEach(list => list.push(iv))
  }
  return out
}

export interface DaySlots { date: string; slots: { start: string; staff_id: string }[] }

/**
 * Free slots for a service on `days` days from `fromDate` (business time zone).
 * With no staff given, each start time goes to the least busy free staff member.
 */
export async function availableSlots(db: DB, userId: string, settings: Settings, p: {
  service: ServiceRow & { staff_ids: string[] }; staff: StaffRow[]; staffId?: string | null
  fromDate: string; days: number; excludeAppointmentId?: string; now?: number; ignoreNotice?: boolean
}): Promise<DaySlots[]> {
  const now = p.now ?? Date.now()
  const tz = settings.timezone
  const candidates = staffForService(p.service, p.staff).filter(s => !p.staffId || s.id === p.staffId)
  const days = Math.max(1, Math.min(31, p.days))
  const from = Date.parse(p.fromDate + 'T00:00:00Z') - 14 * 3600_000
  const to = Date.parse(addDays(p.fromDate, days) + 'T00:00:00Z') + 14 * 3600_000
  const busy = await busyFor(db, userId, candidates.map(s => s.id), from, to, p.excludeAppointmentId)
  const latest = p.ignoreNotice ? undefined : now + settings.max_advance_days * 86400_000
  const out: DaySlots[] = []
  for (let i = 0; i < days; i++) {
    const dateKey = addDays(p.fromDate, i)
    const byStart = new Map<number, { staff_id: string; load: number }>()
    for (const s of candidates) {
      const list = busy.get(s.id) || []
      const load = list.reduce((n, b) => n + (dateKeyIn(b.start, tz) === dateKey ? b.end - b.start : 0), 0)
      const slots = computeSlots({
        dateKey, tz, workingHours: s.working_hours, durationMin: p.service.duration_min,
        bufferBeforeMin: p.service.buffer_before_min, bufferAfterMin: p.service.buffer_after_min,
        intervalMin: settings.slot_interval_min, busy: list, now, minNoticeMin: p.ignoreNotice ? 0 : settings.min_notice_min, latestStart: latest,
      })
      for (const st of slots) {
        const cur = byStart.get(st)
        if (!cur || load < cur.load) byStart.set(st, { staff_id: s.id, load })
      }
    }
    out.push({ date: dateKey, slots: Array.from(byStart.entries()).sort((a, b) => a[0] - b[0]).map(([st, v]) => ({ start: new Date(st).toISOString(), staff_id: v.staff_id })) })
  }
  return out
}

// ── Contacts & risk ───────────────────────────────────────────────────────────

/** Existing contact for the phone, or a new one with the columns in `added` (when the plan's contact limit allows). */
export async function findOrCreateContact(db: DB, userId: string, phone: string, name?: string | null, email?: string | null, added: Record<string, unknown> = {}): Promise<string | null> {
  const p = cleanPhone(phone)
  if (!p) return null
  const { data: found } = await db.from('contacts').select('id, name, email').eq('user_id', userId).in('phone', storedForms(p)).limit(1)
  const row = found?.[0] as { id: string; name?: string | null; email?: string | null } | undefined
  if (row) {
    const patch: Record<string, string> = {}
    if (!row.name && name) patch.name = name.slice(0, 200)
    if (!row.email && email) patch.email = email.slice(0, 200)
    if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', row.id)
    return row.id
  }
  const limit = await checkPlanLimit(userId, 'contacts')
  if (!limit.allowed) return null
  const { data: created } = await db.from('contacts').insert({ user_id: userId, phone: p, name: name ? name.slice(0, 200) : null, email: email || null, tags: [], ...added }).select('id').maybeSingle()
  const id = (created as { id: string } | null)?.id || null
  if (id) await newContact(userId, { id, phone: p, name, email }, 'appointment')
  return id
}

export async function riskFor(db: DB, userId: string, phone: string, startsAt: number, depositPaid: boolean, confirmed: boolean) {
  const p = cleanPhone(phone)
  const { data } = await db.from('appointments').select('status, starts_at, cancelled_at, cancel_reason, reminder_asked_at, customer_confirmed_at')
    .eq('user_id', userId).eq('customer_phone', p).lt('starts_at', new Date().toISOString()).order('starts_at', { ascending: false }).limit(50)
  const rows = (data || []) as { status: string; starts_at: string; cancelled_at: string | null; cancel_reason: string | null; reminder_asked_at: string | null; customer_confirmed_at: string | null }[]
  const history = {
    completed: rows.filter(r => r.status === 'completed').length,
    noShows: rows.filter(r => r.status === 'no_show').length,
    lateCancels: rows.filter(r => r.status === 'cancelled' && r.cancel_reason === 'customer' && r.cancelled_at && Date.parse(r.starts_at) - Date.parse(r.cancelled_at) < 24 * 3600_000).length,
    unconfirmedReminders: rows.filter(r => r.reminder_asked_at && !r.customer_confirmed_at && r.status !== 'completed').length,
  }
  return { ...noShowRisk({ history, leadHours: (startsAt - Date.now()) / 3600_000, depositPaid, customerConfirmed: confirmed }), history }
}

// ── WhatsApp conversation state ───────────────────────────────────────────────

export async function setWaSession(db: DB, userId: string, phone: string, instanceId: string | null, kind: string, state: Record<string, unknown>, until: number | Date) {
  await db.from('appointment_wa_sessions').upsert({
    user_id: userId, phone: cleanPhone(phone), instance_id: instanceId, kind, state,
    expires_at: (until instanceof Date ? until : new Date(Date.now() + until * 60_000)).toISOString(), updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,phone' })
}
export async function clearWaSession(db: DB, userId: string, phone: string) {
  await db.from('appointment_wa_sessions').delete().eq('user_id', userId).eq('phone', cleanPhone(phone))
}

// ── Notifications ─────────────────────────────────────────────────────────────

export const manageUrl = (a: Pick<AppointmentRow, 'manage_token'>) => publicUrl(`/book/manage/${a.manage_token}`)
export const bookUrl = (s: Settings) => (s.slug ? publicUrl(`/book/${s.slug}`) : publicUrl('/'))

export type NoticeKind = 'booked' | 'booked_ask' | 'pending_payment' | 'paid' | 'hold_expired' | 'reminder' | 'reminder_ask' | 'cancelled' | 'rescheduled' | 'confirmed_reply'

/** Whether the customer may still cancel or move it themselves (link or WhatsApp). */
export function customerCanChange(s: Settings, a: Pick<AppointmentRow, 'status' | 'starts_at'>, now = Date.now()): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(a.status) && s.allow_customer_cancel
    && Date.parse(a.starts_at) > now && Date.parse(a.starts_at) - now >= s.cancel_notice_min * 60_000
}

/** An answer to this question belongs to these appointments, until the last of them starts. */
async function rememberQuestion(db: DB, a: AppointmentRow, instanceId: string | null, kind: 'confirm' | 'reminder') {
  const phone = cleanPhone(a.customer_phone)
  const { data } = await db.from('appointment_wa_sessions').select('kind, state, expires_at').eq('user_id', a.user_id).eq('phone', phone).maybeSingle()
  const open = data as { kind: string; state: { ids?: string[]; appointment_id?: string }; expires_at: string } | null
  const mine = open && ['confirm', 'reminder', 'which'].includes(open.kind) && Date.parse(open.expires_at) > Date.now()
  const others = mine ? (open.state.ids || [open.state.appointment_id || '']).filter(id => id && id !== a.id) : []
  const until = Math.max(Date.parse(a.starts_at), others.length ? Date.parse(open!.expires_at) : 0)
  // Numbers were offered by a reminder that is still open.
  await setWaSession(db, a.user_id, phone, instanceId, others.length && open!.kind === 'reminder' ? 'reminder' : kind, { ids: [...others, a.id].slice(-10) }, new Date(until))
}

const OWN_TEMPLATE: NoticeKind[] = ['reminder', 'reminder_ask', 'booked', 'booked_ask', 'paid']

/** Sends one appointment message to the customer. Never throws. */
export async function notifyCustomer(db: DB, settings: Settings, a: AppointmentRow, kind: NoticeKind, extra: { payUrl?: string; instance?: Instance | null } = {}): Promise<SendResult> {
  try {
    if (!a.customer_phone) return { ok: false, error: 'no_phone' }
    const lang: Lang = await messageLang(db, a.user_id, settings.message_language)
    const [svc, stf] = await Promise.all([
      a.service_id ? db.from('appointment_services').select('name').eq('id', a.service_id).maybeSingle() : Promise.resolve({ data: null }),
      a.staff_id ? db.from('appointment_staff').select('name').eq('id', a.staff_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const service = (svc.data as { name?: string } | null)?.name || ''
    const staff = (stf.data as { name?: string } | null)?.name
    const when = fmtWhen(a.starts_at, settings.timezone, lang)
    const vars = {
      name: a.customer_name || '', service, staff: staff ? ` · ${staff}` : '', when,
      business: settings.business_name || '', link: manageUrl(a), book: bookUrl(settings),
      amount: fmtMoney(Number(a.deposit_amount) || 0, a.currency || settings.currency, lang),
      minutes: linkMinutes(settings.hold_minutes), pay: extra.payUrl || '',
    }
    const instance = extra.instance !== undefined ? extra.instance : await pickInstance(db, a.user_id, settings.instance_id)
    // Outside the 24-hour window an official number needs the template of this very message.
    const basics = [vars.name || '-', service || '-', when, vars.business || '-']
    const messageKind: KindMessage | undefined = kind === 'cancelled' || kind === 'hold_expired' ? { kind: 'appointments_cancelled', params: basics }
      : kind === 'rescheduled' ? { kind: 'appointments_rescheduled', params: basics }
      : kind === 'pending_payment' ? { kind: 'appointments_payment', params: [basics[0], basics[1], vars.amount, vars.pay] }
      : undefined
    // A reminder only offers what the customer can still do.
    const text = kind === 'reminder_ask' && !customerCanChange(settings, a) ? 'reminder_ask_confirm' : kind
    const r = await sendCustomerText({
      db, userId: a.user_id, instance, phone: a.customer_phone, contactId: a.contact_id, text: waText(lang, text, vars), messageKind,
      ...(OWN_TEMPLATE.includes(kind) ? { template: { name: settings.wa_template_name, lang: settings.wa_template_lang, params: basics.slice(0, 3) } } : {}),
    })
    if (!r.ok) console.log(`[appointments] notice ${kind} not sent: ${r.error}`)
    // Replies to these messages are understood (confirm / reschedule / cancel).
    if (r.ok && (kind === 'booked_ask' || kind === 'reminder_ask')) await rememberQuestion(db, a, instance?.id || null, kind === 'booked_ask' ? 'confirm' : 'reminder')
    return r
  } catch (e) {
    console.error('[appointments] notify failed:', (e as Error)?.message)
    return { ok: false, error: 'send_failed' }
  }
}

/** The payment page of an appointment that waits for its deposit; a new one when the old one is closed. */
export async function depositLink(db: DB, settings: Settings, a: AppointmentRow): Promise<{ url: string; appointment: AppointmentRow } | null> {
  if (a.status !== 'pending_payment' || !(Number(a.deposit_amount) > 0)) return null
  if (a.payment_id) {
    const { data } = await db.from('appointment_payments').select('url, status').eq('id', a.payment_id).maybeSingle()
    const p = data as { url: string | null; status: string } | null
    if (p?.status === 'pending' && p.url && a.hold_expires_at && Date.parse(a.hold_expires_at) > Date.now()) return { url: p.url, appointment: a }
  }
  const { data: svc } = a.service_id ? await db.from('appointment_services').select('name').eq('id', a.service_id).maybeSingle() : { data: null }
  const link = await createPaymentLink(db, settings, {
    userId: a.user_id, kind: 'deposit', refId: a.id, amount: Number(a.deposit_amount), currency: a.currency,
    description: [(svc as { name?: string } | null)?.name, settings.business_name].filter(Boolean).join(' — ') || 'Deposit',
    customerEmail: a.customer_email, successUrl: `${manageUrl(a)}?paid=1`, cancelUrl: manageUrl(a), holdMinutes: settings.hold_minutes,
  })
  const upd = check(await db.from('appointments').update({ payment_id: link.paymentId, hold_expires_at: link.expiresAt, deposit_status: 'pending' })
    .eq('id', a.id).eq('status', 'pending_payment').select('*').maybeSingle()) as AppointmentRow | null
  return upd ? { url: link.url, appointment: upd } : null
}

// ── Booking ───────────────────────────────────────────────────────────────────

export type BookSource = 'dashboard' | 'public' | 'whatsapp' | 'api' | 'waitlist'
/** The source of a contact that a booking creates. */
const BOOKED_BY: Record<BookSource, { source: ContactSource; source_detail?: Record<string, string> }> = {
  dashboard: { source: 'manual' }, api: { source: 'api' }, whatsapp: { source: 'whatsapp' },
  public: { source: 'form', source_detail: { form: 'booking' } }, waitlist: { source: 'form', source_detail: { form: 'waitlist' } },
}
export interface BookInput {
  serviceId: string
  staffId?: string | null
  startsAt: string
  name?: string | null
  phone: string
  email?: string | null
  notes?: string | null
  source: BookSource
  createdBy?: string | null
  /** Columns of the customer when the booking creates them (newContactFields). */
  newContact?: Record<string, unknown>
  /** Dashboard only: book outside working hours / notice rules. */
  override?: boolean
  /** Dashboard only: ask this customer for the deposit even if not required by settings. */
  requestDeposit?: boolean
  /** false = do not message the customer. */
  notify?: boolean
  instance?: Instance | null
}
export type BookResult =
  | { ok: true; appointment: AppointmentRow; payUrl?: string; /** The message to the customer; missing = none was wanted. */ notified?: SendResult; risk: { score: number; level: string; reasons: string[] } }
  | { ok: false; code: 'service_not_found' | 'staff_not_found' | 'invalid_time' | 'outside_hours' | 'slot_taken' | 'invalid_phone' | 'payment_failed' | 'too_soon'; error: string }

const fail = (code: Extract<BookResult, { ok: false }>['code'], error: string): BookResult => ({ ok: false, code, error })

export async function bookAppointment(db: DB, userId: string, settings: Settings, access: Access, input: BookInput): Promise<BookResult> {
  // A number typed in a form may miss its country code. From WhatsApp, a call or the API it is complete, unless it starts with 0.
  const typed = input.source === 'dashboard' || input.source === 'public' || phoneProblem(input.phone)
  const phone = typed ? await typedPhone(db, userId, input.phone) : normalizePhone(input.phone)
  if (!phone) return fail('invalid_phone', 'A valid WhatsApp number is required')
  const services = await loadServices(db, userId, { activeOnly: true })
  const service = services.find(s => s.id === input.serviceId)
  if (!service || (input.source === 'public' && !service.is_public)) return fail('service_not_found', 'Service not found')
  const staff = staffForService(service, await loadStaff(db, userId, { activeOnly: true }))
  const start = Date.parse(input.startsAt)
  if (!Number.isFinite(start)) return fail('invalid_time', 'Invalid start time')
  const end = start + service.duration_min * 60_000
  const now = Date.now()
  const override = input.source === 'dashboard' && input.override === true
  if (!override) {
    if (start < now + settings.min_notice_min * 60_000 && input.source !== 'dashboard' && input.source !== 'waitlist') return fail('too_soon', 'This time is too soon to book')
    if (start < now - 60_000) return fail('invalid_time', 'This time has passed')
  }

  // Staff: the one asked for, else the least busy free one at that time.
  const pool = input.staffId ? staff.filter(s => s.id === input.staffId) : staff
  if (!pool.length) return fail('staff_not_found', 'No staff member offers this service')
  const busy = await busyFor(db, userId, pool.map(s => s.id), start - 86400_000, end + 86400_000)
  const inHours = (s: StaffRow) => withinWorkingHours(start, service.duration_min, s.working_hours, settings.timezone)
  const free = pool.filter(s => (override || inHours(s)) && isFree({ start, end }, service, busy.get(s.id) || [], !override))
  if (!free.length) {
    const anyInHours = pool.some(inHours)
    return anyInHours || override ? fail('slot_taken', 'This time is no longer available') : fail('outside_hours', 'Outside working hours')
  }
  const load = (id: string) => (busy.get(id) || []).filter(b => dateKeyIn(b.start, settings.timezone) === dateKeyIn(start, settings.timezone)).reduce((n, b) => n + b.end - b.start, 0)
  const chosen = free.sort((a, b) => Number(inHours(b)) - Number(inHours(a)) || load(a.id) - load(b.id))[0]

  const name = (input.name || '').trim().slice(0, 120) || null
  const email = typeof input.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ? input.email.trim().slice(0, 200) : null
  const contactId = await findOrCreateContact(db, userId, phone, name, email, { ...input.newContact, ...BOOKED_BY[input.source] })
  const risk = await riskFor(db, userId, phone, start, false, false)
  const level = riskLevel(risk.score, settings.no_show_threshold)
  const highRisk = settings.no_show_protection && input.source !== 'dashboard' && risk.score >= settings.no_show_threshold

  // Deposit: settings / service override, or forced for high-risk customers (#108).
  const canCharge = access.deposits && await paymentsConfigured(db, userId, settings) && input.source !== 'api'
  let deposit = 0
  if (canCharge) {
    if (input.source === 'dashboard') deposit = input.requestDeposit ? depositFor(settings, service, { force: true }) : 0
    else deposit = depositFor(settings, service, { force: highRisk && settings.no_show_action === 'deposit' })
  }
  const status = deposit > 0 ? 'pending_payment'
    : input.source === 'dashboard' ? 'confirmed'
    : highRisk ? 'pending' : 'confirmed'

  const ins = await db.from('appointments').insert({
    user_id: userId, service_id: service.id, staff_id: chosen.id, contact_id: contactId,
    customer_name: name, customer_phone: phone, customer_email: email,
    starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
    status, source: input.source, notes: input.notes ? String(input.notes).slice(0, 2000) : null,
    price: service.price, currency: settings.currency, deposit_amount: deposit,
    deposit_status: deposit > 0 ? 'pending' : 'none',
    hold_expires_at: deposit > 0 ? new Date(now + linkMinutes(settings.hold_minutes) * 60_000).toISOString() : null,
    risk_score: risk.score, created_by: input.createdBy || null,
    manage_token: randomBytes(18).toString('hex'),
  }).select('*').single()
  if (ins.error) {
    if ((ins.error as { code?: string }).code === '23P01') return fail('slot_taken', 'This time is no longer available')
    check(ins as { data: unknown; error: unknown })
  }
  let appt = ins.data as AppointmentRow

  let payUrl: string | undefined
  if (deposit > 0) {
    try {
      const link = await createPaymentLink(db, settings, {
        userId, kind: 'deposit', refId: appt.id, amount: deposit, currency: settings.currency,
        description: `${service.name} — ${settings.business_name || ''}`.trim(),
        customerEmail: email,
        successUrl: `${manageUrl(appt)}?paid=1`, cancelUrl: manageUrl(appt), holdMinutes: settings.hold_minutes,
      })
      payUrl = link.url
      const upd = await db.from('appointments').update({ payment_id: link.paymentId, hold_expires_at: link.expiresAt }).eq('id', appt.id).select('*').single()
      if (upd.data) appt = upd.data as AppointmentRow
    } catch (e) {
      console.error('[appointments] deposit link failed:', (e as Error)?.message)
      await db.from('appointments').delete().eq('id', appt.id)
      if (input.source !== 'dashboard') await tellPaymentDown(db, userId)
      return fail('payment_failed', 'The payment link could not be created')
    }
  }

  let notified: SendResult | undefined
  if (input.notify !== false) {
    const kind: NoticeKind = status === 'pending_payment' ? 'pending_payment' : status === 'pending' ? 'booked_ask' : 'booked'
    notified = await notifyCustomer(db, settings, appt, kind, { payUrl, instance: input.instance })
  }
  await pushToGoogle(db, settings, appt).catch(() => {})
  await import('@/lib/automation-hooks/emit').then(m => m.emitAppointmentBooked(userId, appt)).catch(() => {}) // Zapier / Make: appointment.booked
  return { ok: true, appointment: appt, payUrl, notified, risk: { score: risk.score, level, reasons: risk.reasons } }
}

// ── Changes ───────────────────────────────────────────────────────────────────

export async function getAppointment(db: DB, userId: string, id: string): Promise<AppointmentRow | null> {
  return (check(await db.from('appointments').select('*').eq('user_id', userId).eq('id', id).maybeSingle()) as AppointmentRow | null)
}

const ACTIVE = ACTIVE_STATUSES as unknown as string[]

export const tellPaymentDown = (db: DB, userId: string) => tellBusiness(db, userId, {
  code: 'appointments_payment_down', onceInDays: 1, link: '/dashboard/appointments/settings',
  title: 'Customers cannot pay your deposit', body: 'The payment link could not be created. Check your Stripe keys in Appointments → Settings.',
})

const tellRefundDue = (db: DB, a: AppointmentRow) => {
  const name = a.customer_name || `+${a.customer_phone}`, amount = amountText(a.deposit_amount, a.currency)
  return tellBusiness(db, a.user_id, {
    code: 'appointments_refund_due', params: { name, amount }, appointmentId: a.id, link: `/dashboard/appointments?open=${a.id}`,
    title: `${name} paid for an appointment that is cancelled`, body: `Refund the ${amount} deposit in Stripe, then mark it as refunded.`,
  })
}

/**
 * Cancels an active appointment once: a second call (cron and webhook at the
 * same moment, two taps) gives back the row and sends nothing. The payment
 * page is closed first; by 'system' (deposit not paid in time) the appointment
 * stands when the customer paid at the last moment.
 */
export async function cancelAppointment(db: DB, settings: Settings, a: AppointmentRow, opts: { by: 'business' | 'customer' | 'system'; reason?: string; notify?: boolean; kind?: NoticeKind }) {
  let paidNow = false
  if (a.deposit_status === 'pending' && (await closePayment(db, settings, a.payment_id)) === 'paid') {
    await markPaymentPaid(db, a.payment_id as string, { quiet: opts.by !== 'system' })
    a = (await getAppointment(db, a.user_id, a.id)) || a
    if (opts.by === 'system') return a
    paidNow = true
  }
  const updated = check(await db.from('appointments').update({
    status: 'cancelled', cancelled_at: new Date().toISOString(),
    cancel_reason: opts.by === 'customer' ? 'customer' : (opts.reason || opts.by).slice(0, 300),
    deposit_status: a.deposit_status === 'pending' ? 'expired' : a.deposit_status,
    hold_expires_at: null, reminder_retry_at: null, updated_at: new Date().toISOString(),
  }).eq('id', a.id).eq('user_id', a.user_id).in('status', opts.by === 'system' ? ['pending_payment'] : ACTIVE).select('*').maybeSingle()) as AppointmentRow | null
  if (!updated) return (await getAppointment(db, a.user_id, a.id)) || a
  if (paidNow) await tellRefundDue(db, updated)
  if (opts.notify !== false) await notifyCustomer(db, settings, updated, opts.kind || 'cancelled')
  await removeFromGoogle(db, updated).catch(() => {})
  if (a.service_id && a.staff_id && Date.parse(a.starts_at) > Date.now()) {
    const { offerFreedSlot } = await import('./waitlist')
    await offerFreedSlot(db, settings, { serviceId: a.service_id, staffId: a.staff_id, startsAt: a.starts_at }).catch(e => console.error('[appointments] waitlist offer failed:', e?.message))
  }
  return updated
}

/** What the dashboard shows after a message: whether it left, and why not. */
export const sendingOut = (r: SendResult | undefined) => (r ? { sent: r.ok, error: r.ok ? null : r.error || 'send_failed' } : null)

export const canCancel = (a: Pick<AppointmentRow, 'status'>) => ACTIVE.includes(a.status)

export type ChangeResult = { ok: true; appointment: AppointmentRow; notified?: SendResult } | { ok: false; code: string; error: string }
const refuse = (code: string, error: string): ChangeResult => ({ ok: false, code, error })

/** Confirm, complete or no-show: the same rules for the dashboard and the API. */
export async function setAppointmentStatus(db: DB, settings: Settings, a: AppointmentRow, action: 'confirm' | 'complete' | 'no_show'): Promise<ChangeResult> {
  const from = action === 'confirm' ? ['pending', 'pending_payment'] : [...ACTIVE, 'completed', 'no_show']
  const wrong = () => refuse('invalid_status', action === 'confirm' ? 'Only pending appointments can be confirmed' : 'This appointment is cancelled')
  if (!from.includes(a.status)) return wrong()
  // Over without the deposit: nobody should still pay it. Confirmed by hand: the customer still may.
  const expired = action !== 'confirm' && a.deposit_status === 'pending' && (await closePayment(db, settings, a.payment_id)) === 'closed'
  const updated = check(await db.from('appointments').update({
    status: action === 'confirm' ? 'confirmed' : action === 'complete' ? 'completed' : 'no_show', hold_expires_at: null,
    ...(expired ? { deposit_status: 'expired' } : {}), updated_at: new Date().toISOString(),
  }).eq('id', a.id).eq('user_id', a.user_id).in('status', from).select('*').maybeSingle()) as AppointmentRow | null
  if (!updated) return wrong()
  if (action === 'confirm') await pushToGoogle(db, settings, updated).catch(() => {})
  return { ok: true, appointment: updated }
}

/** What starts again when an appointment gets a new time. */
export const movedFields = () => ({
  reminders_sent: [] as number[], moved_at: new Date().toISOString(), reminder_retry_at: null, reminder_error: null, reminder_asked_at: null,
  customer_confirmed_at: null, updated_at: new Date().toISOString(),
})

export async function rescheduleAppointment(db: DB, settings: Settings, a: AppointmentRow, p: {
  startsAt: string; staffId?: string | null; override?: boolean; notify?: boolean
  /** The customer moves it: the minimum notice counts. */
  byCustomer?: boolean
}): Promise<ChangeResult> {
  if (!ACTIVE.includes(a.status)) return refuse('invalid_status', 'This appointment can no longer be moved')
  const start = Date.parse(p.startsAt)
  if (!Number.isFinite(start)) return refuse('invalid_time', 'Invalid start time')
  if (!p.override && start < Date.now() - 60_000) return refuse('invalid_time', 'This time has passed')
  if (p.byCustomer && start < Date.now() + settings.min_notice_min * 60_000) return refuse('too_soon', 'This time is too soon to book')
  const service = (await loadServices(db, a.user_id)).find(s => s.id === a.service_id)
  const duration = service ? service.duration_min : Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000)
  const end = start + duration * 60_000
  const staffId = p.staffId || a.staff_id
  const everybody = await loadStaff(db, a.user_id)
  const staff = everybody.find(s => s.id === staffId)
  if (!staff || (staffId !== a.staff_id && service && !staffForService(service, everybody).some(s => s.id === staffId))) return refuse('staff_not_found', 'Staff member not found')
  if (!p.override && !withinWorkingHours(start, duration, staff.working_hours, settings.timezone)) return refuse('outside_hours', 'Outside working hours')
  const busy = (await busyFor(db, a.user_id, [staff.id], start - 86400_000, end + 86400_000, a.id)).get(staff.id) || []
  if (!isFree({ start, end }, service, busy, !p.override)) return refuse('slot_taken', 'This time is no longer available')
  const r = await db.from('appointments').update({
    starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), staff_id: staff.id, ...movedFields(),
  }).eq('id', a.id).eq('user_id', a.user_id).in('status', ACTIVE).select('*').maybeSingle()
  if (r.error && (r.error as { code?: string }).code === '23P01') return refuse('slot_taken', 'This time is no longer available')
  let updated = check(r) as AppointmentRow | null
  if (!updated) return refuse('invalid_status', 'This appointment can no longer be moved')
  if (a.staff_id && a.staff_id !== staff.id && a.google_event_id) {
    // The event stays in the first person's calendar otherwise.
    await removeFromGoogle(db, a).catch(() => {})
    updated = { ...updated, google_event_id: null }
  }
  const notified = p.notify !== false ? await notifyCustomer(db, settings, updated, 'rescheduled') : undefined
  await pushToGoogle(db, settings, updated).catch(() => {})
  if (a.service_id && a.staff_id && Date.parse(a.starts_at) > Date.now()) {
    const { offerFreedSlot } = await import('./waitlist')
    await offerFreedSlot(db, settings, { serviceId: a.service_id, staffId: a.staff_id, startsAt: a.starts_at }).catch(() => {})
  }
  return { ok: true, appointment: updated, notified }
}

interface PaymentRow { id: string; user_id: string; kind: string; ref_id: string; status: string; amount: number; currency: string }

/**
 * A deposit / ticket payment was completed (webhook, return page or cron).
 * Only one caller gets the payment; the others find it taken and stop. When
 * something fails afterwards the payment is given back, for the next try.
 * `quiet`: record it without a message to the customer.
 */
export async function markPaymentPaid(db: DB, paymentId: string, opts: { quiet?: boolean } = {}): Promise<void> {
  const p = check(await db.from('appointment_payments').select('*').eq('id', paymentId).maybeSingle()) as PaymentRow | null
  if (!p || p.status === 'paid' || p.status === 'refunded') return
  const mine = check(await db.from('appointment_payments').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', p.id).eq('status', p.status).select('id')) as unknown[]
  if (!mine?.length) return
  try {
    const settings = await loadSettings(db, p.user_id)
    if (p.kind === 'event_ticket') await (await import('./events')).onTicketPaid(db, settings, p, opts.quiet === true)
    else await onDepositPaid(db, settings, p, opts.quiet === true)
  } catch (e) {
    await db.from('appointment_payments').update({ status: p.status, paid_at: null }).eq('id', p.id)
    throw e
  }
}

export const tellOrphanPayment = (db: DB, p: Pick<PaymentRow, 'user_id' | 'amount' | 'currency'>) => tellBusiness(db, p.user_id, {
  code: 'appointments_payment_orphan', params: { amount: amountText(p.amount, p.currency) }, link: '/dashboard/appointments',
  title: `A payment of ${amountText(p.amount, p.currency)} arrived for something you deleted`, body: 'The booking or event no longer exists. Refund the payment in Stripe.',
})

async function onDepositPaid(db: DB, settings: Settings, p: PaymentRow, quiet: boolean): Promise<void> {
  const paid = { deposit_status: 'paid', hold_expires_at: null, payment_id: p.id, updated_at: new Date().toISOString() }
  const set = (patch: Record<string, unknown>, a: AppointmentRow) =>
    db.from('appointments').update(patch).eq('id', a.id).eq('status', a.status).select('*').maybeSingle()
  // Twice: the appointment may change between reading and writing.
  for (let i = 0; i < 2; i++) {
    const a = await getAppointment(db, p.user_id, p.ref_id)
    if (!a) return tellOrphanPayment(db, p)
    let done: AppointmentRow | null
    let refund = false
    if (a.status === 'cancelled') {
      // Released because the deposit was late and the time is still free: the booking stands again.
      const back = a.cancel_reason === 'deposit_unpaid' && Date.parse(a.starts_at) > Date.now()
        ? await set({ ...paid, status: 'confirmed', cancelled_at: null, cancel_reason: null, google_event_id: null }, a) : null
      if (back?.error && (back.error as { code?: string }).code !== '23P01') check(back)
      done = (back?.data as AppointmentRow | null) || null
      if (!done) { done = check(await set(paid, a)) as AppointmentRow | null; refund = !!done }
    } else {
      done = check(await set({ ...paid, ...(['pending', 'pending_payment'].includes(a.status) ? { status: 'confirmed' } : {}) }, a)) as AppointmentRow | null
    }
    if (!done) continue
    if (refund) return tellRefundDue(db, done)
    if (done.status === 'confirmed' && !quiet) {
      await notifyCustomer(db, settings, done, 'paid')
      await pushToGoogle(db, settings, done).catch(() => {})
    }
    return
  }
  throw new Error('appointment changed while its deposit was recorded')
}

// ── Dashboard serialisation ───────────────────────────────────────────────────

export function appointmentOut(a: AppointmentRow, settings: Pick<Settings, 'no_show_threshold'>) {
  const { manage_token, ...rest } = a
  return { ...rest, price: Number(a.price) || 0, deposit_amount: Number(a.deposit_amount) || 0, risk_level: riskLevel(a.risk_score || 0, settings.no_show_threshold), manage_url: manageUrl({ manage_token }) }
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const todayKey = (tz: string) => dateKeyIn(Date.now(), tz)
export const cleanPhoneOrNull = (v: unknown) => { const p = cleanPhone(v); return p.length >= 7 ? p : null }
