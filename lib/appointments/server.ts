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
  ACTIVE_STATUSES, computeSlots, dateKeyIn, addDays, depositFor, noShowRisk, riskLevel, withinWorkingHours,
  sanitizeWorkingHours, slugify, SLUG_RE, validTz, cleanPhone, type Interval, type WorkingHours,
} from './core'
import {
  fmtWhen, fmtMoney, messageLang, pickInstance, publicUrl, sendCustomerText, waText, type Lang, type Instance,
} from './messaging'
import { createPaymentLink, paymentsConfigured } from './payments'
import { pushToGoogle, removeFromGoogle } from './google'
import { newContact } from '../outgoing-webhooks'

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
  if (!validTz(s.timezone)) s.timezone = 'UTC'
  return s
}

export async function loadSettings(db: DB, userId: string): Promise<Settings> {
  const row = check(await db.from('appointment_settings').select('*').eq('user_id', userId).maybeSingle())
  return withDefaults(userId, row as Partial<Settings> | null)
}

/** Settings row, created on first use with a unique public slug. */
export async function ensureSettings(db: DB, userId: string): Promise<Settings> {
  const existing = check(await db.from('appointment_settings').select('*').eq('user_id', userId).maybeSingle())
  if (existing && (existing as Settings).slug) return withDefaults(userId, existing as Settings)
  const { data: owner } = await db.from('users').select('name, company_name, timezone').eq('id', userId).maybeSingle()
  const o = (owner || {}) as { name?: string; company_name?: string; timezone?: string }
  const base = slugify(o.company_name || o.name || '') || 'book'
  let slug = SLUG_RE.test(base) ? base : `book-${randomBytes(3).toString('hex')}`
  for (let i = 0; i < 5; i++) {
    const { data: taken } = await db.from('appointment_settings').select('user_id').eq('slug', slug).maybeSingle()
    if (!taken || (taken as { user_id: string }).user_id === userId) break
    slug = `${base.slice(0, 32)}-${randomBytes(2).toString('hex')}`
  }
  const patch = { user_id: userId, slug, business_name: o.company_name || o.name || null, timezone: validTz(o.timezone) ? o.timezone : 'UTC' }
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

/** Busy intervals per staff member in [from, to): active appointments + time off (own and business-wide). */
export async function busyFor(db: DB, userId: string, staffIds: string[], from: number, to: number, excludeAppointmentId?: string): Promise<Map<string, Interval[]>> {
  const out = new Map<string, Interval[]>(staffIds.map(id => [id, []]))
  if (!staffIds.length) return out
  const fromIso = new Date(from - 24 * 3600_000).toISOString()
  const toIso = new Date(to + 24 * 3600_000).toISOString()
  const appts = (check(await db.from('appointments').select('id, staff_id, starts_at, ends_at')
    .eq('user_id', userId).in('staff_id', staffIds).in('status', ACTIVE_STATUSES as unknown as string[])
    .lt('starts_at', toIso).gt('ends_at', fromIso)) || []) as { id: string; staff_id: string; starts_at: string; ends_at: string }[]
  for (const a of appts) {
    if (a.id === excludeAppointmentId) continue
    out.get(a.staff_id)?.push({ start: Date.parse(a.starts_at), end: Date.parse(a.ends_at) })
  }
  const off = (check(await db.from('appointment_time_off').select('staff_id, starts_at, ends_at')
    .eq('user_id', userId).lt('starts_at', toIso).gt('ends_at', fromIso)) || []) as { staff_id: string | null; starts_at: string; ends_at: string }[]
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
  const { data: found } = await db.from('contacts').select('id, name, email').eq('user_id', userId).in('phone', [p, `+${p}`]).limit(1)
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
  const { data } = await db.from('appointments').select('status, starts_at, cancelled_at, cancel_reason, reminders_sent, customer_confirmed_at')
    .eq('user_id', userId).eq('customer_phone', p).lt('starts_at', new Date().toISOString()).order('starts_at', { ascending: false }).limit(50)
  const rows = (data || []) as { status: string; starts_at: string; cancelled_at: string | null; cancel_reason: string | null; reminders_sent: number[] | null; customer_confirmed_at: string | null }[]
  const history = {
    completed: rows.filter(r => r.status === 'completed').length,
    noShows: rows.filter(r => r.status === 'no_show').length,
    lateCancels: rows.filter(r => r.status === 'cancelled' && r.cancel_reason === 'customer' && r.cancelled_at && Date.parse(r.starts_at) - Date.parse(r.cancelled_at) < 24 * 3600_000).length,
    unconfirmedReminders: rows.filter(r => (r.reminders_sent || []).length > 0 && !r.customer_confirmed_at && r.status !== 'completed').length,
  }
  return { ...noShowRisk({ history, leadHours: (startsAt - Date.now()) / 3600_000, depositPaid, customerConfirmed: confirmed }), history }
}

// ── WhatsApp conversation state ───────────────────────────────────────────────

export async function setWaSession(db: DB, userId: string, phone: string, instanceId: string | null, kind: string, state: Record<string, unknown>, ttlMin: number) {
  await db.from('appointment_wa_sessions').upsert({
    user_id: userId, phone: cleanPhone(phone), instance_id: instanceId, kind, state,
    expires_at: new Date(Date.now() + ttlMin * 60_000).toISOString(), updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,phone' })
}
export async function clearWaSession(db: DB, userId: string, phone: string) {
  await db.from('appointment_wa_sessions').delete().eq('user_id', userId).eq('phone', cleanPhone(phone))
}

// ── Notifications ─────────────────────────────────────────────────────────────

export const manageUrl = (a: Pick<AppointmentRow, 'manage_token'>) => publicUrl(`/book/manage/${a.manage_token}`)
export const bookUrl = (s: Settings) => (s.slug ? publicUrl(`/book/${s.slug}`) : publicUrl('/'))

export type NoticeKind = 'booked' | 'booked_ask' | 'pending_payment' | 'paid' | 'hold_expired' | 'reminder' | 'reminder_ask' | 'cancelled' | 'rescheduled' | 'confirmed_reply'

/** Sends one appointment message to the customer. Never throws. */
export async function notifyCustomer(db: DB, settings: Settings, a: AppointmentRow, kind: NoticeKind, extra: { payUrl?: string; instance?: Instance | null } = {}): Promise<boolean> {
  try {
    if (!a.customer_phone) return false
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
      minutes: settings.hold_minutes, pay: extra.payUrl || '',
    }
    const instance = extra.instance !== undefined ? extra.instance : await pickInstance(db, a.user_id, settings.instance_id)
    const r = await sendCustomerText({
      db, userId: a.user_id, instance, phone: a.customer_phone, contactId: a.contact_id,
      text: waText(lang, kind, vars),
      template: { name: settings.wa_template_name, lang: settings.wa_template_lang, params: [a.customer_name || '-', service || '-', when] },
    })
    if (!r.ok) console.log(`[appointments] notice ${kind} not sent: ${r.error}`)
    // Replies to these messages are understood (confirm / reschedule / cancel).
    if (r.ok && (kind === 'booked_ask' || kind === 'reminder_ask')) {
      await setWaSession(db, a.user_id, a.customer_phone, instance?.id || null, kind === 'booked_ask' ? 'confirm' : 'reminder', { appointment_id: a.id }, 48 * 60)
    }
    return r.ok
  } catch (e) {
    console.error('[appointments] notify failed:', (e as Error)?.message)
    return false
  }
}

// ── Booking ───────────────────────────────────────────────────────────────────

export type BookSource = 'dashboard' | 'public' | 'whatsapp' | 'api' | 'waitlist'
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
  | { ok: true; appointment: AppointmentRow; payUrl?: string; risk: { score: number; level: string; reasons: string[] } }
  | { ok: false; code: 'service_not_found' | 'staff_not_found' | 'invalid_time' | 'outside_hours' | 'slot_taken' | 'invalid_phone' | 'payment_failed' | 'too_soon'; error: string }

const fail = (code: Extract<BookResult, { ok: false }>['code'], error: string): BookResult => ({ ok: false, code, error })

export async function bookAppointment(db: DB, userId: string, settings: Settings, access: Access, input: BookInput): Promise<BookResult> {
  const phone = cleanPhone(input.phone)
  if (phone.length < 7 || phone.length > 15) return fail('invalid_phone', 'A valid WhatsApp number is required')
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
  const block = { start: start - service.buffer_before_min * 60_000, end: end + service.buffer_after_min * 60_000 }
  const free = pool.filter(s => (override || withinWorkingHours(start, service.duration_min, s.working_hours, settings.timezone))
    && !(busy.get(s.id) || []).some(b => (override ? start < b.end && b.start < end : block.start < b.end && b.start < block.end)))
  if (!free.length) {
    const anyInHours = pool.some(s => withinWorkingHours(start, service.duration_min, s.working_hours, settings.timezone))
    return anyInHours || override ? fail('slot_taken', 'This time is no longer available') : fail('outside_hours', 'Outside working hours')
  }
  const load = (id: string) => (busy.get(id) || []).filter(b => dateKeyIn(b.start, settings.timezone) === dateKeyIn(start, settings.timezone)).reduce((n, b) => n + b.end - b.start, 0)
  const chosen = free.sort((a, b) => load(a.id) - load(b.id))[0]

  const name = (input.name || '').trim().slice(0, 120) || null
  const email = typeof input.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ? input.email.trim().slice(0, 200) : null
  const contactId = await findOrCreateContact(db, userId, phone, name, email, input.newContact)
  const risk = await riskFor(db, userId, phone, start, false, false)
  const level = riskLevel(risk.score)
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
    hold_expires_at: deposit > 0 ? new Date(now + settings.hold_minutes * 60_000).toISOString() : null,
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
      return fail('payment_failed', 'The payment link could not be created')
    }
  }

  if (input.notify !== false) {
    const kind: NoticeKind = status === 'pending_payment' ? 'pending_payment' : status === 'pending' ? 'booked_ask' : 'booked'
    await notifyCustomer(db, settings, appt, kind, { payUrl, instance: input.instance })
  }
  await pushToGoogle(db, settings, appt).catch(() => {})
  await import('@/lib/automation-hooks/emit').then(m => m.emitAppointmentBooked(userId, appt)).catch(() => {}) // Zapier / Make: appointment.booked
  return { ok: true, appointment: appt, payUrl, risk: { score: risk.score, level, reasons: risk.reasons } }
}

// ── Changes ───────────────────────────────────────────────────────────────────

export async function getAppointment(db: DB, userId: string, id: string): Promise<AppointmentRow | null> {
  return (check(await db.from('appointments').select('*').eq('user_id', userId).eq('id', id).maybeSingle()) as AppointmentRow | null)
}

export async function cancelAppointment(db: DB, settings: Settings, a: AppointmentRow, opts: { by: 'business' | 'customer' | 'system'; reason?: string; notify?: boolean; kind?: NoticeKind }) {
  const r = await db.from('appointments').update({
    status: 'cancelled', cancelled_at: new Date().toISOString(),
    cancel_reason: opts.by === 'customer' ? 'customer' : (opts.reason || opts.by).slice(0, 300),
    deposit_status: a.deposit_status === 'pending' ? 'expired' : a.deposit_status,
    hold_expires_at: null, updated_at: new Date().toISOString(),
  }).eq('id', a.id).eq('user_id', a.user_id).select('*').single()
  const updated = check(r) as AppointmentRow
  if (a.payment_id && a.deposit_status === 'pending') await db.from('appointment_payments').update({ status: 'expired' }).eq('id', a.payment_id).eq('status', 'pending')
  if (opts.notify !== false) await notifyCustomer(db, settings, updated, opts.kind || 'cancelled')
  await removeFromGoogle(db, updated).catch(() => {})
  if (a.service_id && a.staff_id && Date.parse(a.starts_at) > Date.now()) {
    const { offerFreedSlot } = await import('./waitlist')
    await offerFreedSlot(db, settings, { serviceId: a.service_id, staffId: a.staff_id, startsAt: a.starts_at }).catch(e => console.error('[appointments] waitlist offer failed:', e?.message))
  }
  return updated
}

export async function rescheduleAppointment(db: DB, settings: Settings, a: AppointmentRow, p: { startsAt: string; staffId?: string | null; override?: boolean; notify?: boolean }): Promise<{ ok: true; appointment: AppointmentRow } | { ok: false; code: string; error: string }> {
  const services = await loadServices(db, a.user_id)
  const service = services.find(s => s.id === a.service_id)
  const start = Date.parse(p.startsAt)
  if (!Number.isFinite(start)) return { ok: false, code: 'invalid_time', error: 'Invalid start time' }
  const duration = service ? service.duration_min : Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000)
  const end = start + duration * 60_000
  const staffId = p.staffId || a.staff_id
  if (!staffId) return { ok: false, code: 'staff_not_found', error: 'No staff member' }
  const staff = (await loadStaff(db, a.user_id)).find(s => s.id === staffId)
  if (!staff) return { ok: false, code: 'staff_not_found', error: 'Staff member not found' }
  if (!p.override && !withinWorkingHours(start, duration, staff.working_hours, settings.timezone)) return { ok: false, code: 'outside_hours', error: 'Outside working hours' }
  const busy = (await busyFor(db, a.user_id, [staffId], start - 86400_000, end + 86400_000, a.id)).get(staffId) || []
  const before = (service?.buffer_before_min || 0) * 60_000, after = (service?.buffer_after_min || 0) * 60_000
  if (busy.some(b => start - (p.override ? 0 : before) < b.end && b.start < end + (p.override ? 0 : after))) return { ok: false, code: 'slot_taken', error: 'This time is no longer available' }
  const old = { serviceId: a.service_id, staffId: a.staff_id, startsAt: a.starts_at }
  const r = await db.from('appointments').update({
    starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), staff_id: staffId,
    reminders_sent: [], customer_confirmed_at: null, updated_at: new Date().toISOString(),
    ...(a.status === 'pending' ? {} : {}),
  }).eq('id', a.id).eq('user_id', a.user_id).select('*').single()
  if (r.error && (r.error as { code?: string }).code === '23P01') return { ok: false, code: 'slot_taken', error: 'This time is no longer available' }
  const updated = check(r) as AppointmentRow
  if (p.notify !== false) await notifyCustomer(db, settings, updated, 'rescheduled')
  await pushToGoogle(db, settings, updated).catch(() => {})
  if (old.serviceId && old.staffId && Date.parse(old.startsAt) > Date.now()) {
    const { offerFreedSlot } = await import('./waitlist')
    await offerFreedSlot(db, settings, { serviceId: old.serviceId, staffId: old.staffId, startsAt: old.startsAt }).catch(() => {})
  }
  return { ok: true, appointment: updated }
}

/** A deposit / ticket payment was completed (webhook or return-page check). Idempotent. */
export async function markPaymentPaid(db: DB, paymentId: string): Promise<void> {
  const { data: pay } = await db.from('appointment_payments').select('*').eq('id', paymentId).maybeSingle()
  const p = pay as { id: string; user_id: string; kind: string; ref_id: string; status: string } | null
  if (!p || p.status === 'paid') return
  await db.from('appointment_payments').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', p.id)
  const settings = await loadSettings(db, p.user_id)
  if (p.kind === 'event_ticket') {
    const { onTicketPaid } = await import('./events')
    await onTicketPaid(db, settings, p.ref_id)
    return
  }
  const a = await getAppointment(db, p.user_id, p.ref_id)
  if (!a) return
  const patch: Record<string, unknown> = { deposit_status: 'paid', hold_expires_at: null, updated_at: new Date().toISOString() }
  if (a.status === 'pending_payment' || a.status === 'pending') patch.status = 'confirmed'
  if (a.status === 'cancelled' && Date.parse(a.starts_at) > Date.now()) patch.status = 'confirmed' // paid just after the hold expired: rebook if still free
  const r = await db.from('appointments').update(patch).eq('id', a.id).select('*').single()
  if (r.error) {
    // The slot was taken after the hold expired: keep it cancelled, deposit stays "paid" (refund by the business).
    await db.from('appointments').update({ deposit_status: 'paid' }).eq('id', a.id)
    return
  }
  const updated = r.data as AppointmentRow
  if (updated.status === 'confirmed') {
    await notifyCustomer(db, settings, updated, 'paid')
    await pushToGoogle(db, settings, updated).catch(() => {})
  }
}

// ── Dashboard serialisation ───────────────────────────────────────────────────

export function appointmentOut(a: AppointmentRow) {
  const { manage_token, ...rest } = a
  return { ...rest, price: Number(a.price) || 0, deposit_amount: Number(a.deposit_amount) || 0, risk_level: riskLevel(a.risk_score || 0), manage_url: manageUrl({ manage_token }) }
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const todayKey = (tz: string) => dateKeyIn(Date.now(), tz)
export const cleanPhoneOrNull = (v: unknown) => { const p = cleanPhone(v); return p.length >= 7 ? p : null }
