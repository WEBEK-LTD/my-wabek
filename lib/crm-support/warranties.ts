// Warranties & maintenance contracts (roadmap #80) — server side:
// input validation, contact upsert for QR registrations and the reminder sweep.
import { supabaseAdmin } from '../supabase'
import { isAccountSuspended } from '../account-state'
import { isMissingDbObject } from '../db-compat'
import { checkPlanLimit, getUserPlan } from '../middleware'
import { phoneVariants } from '../wa-smart-send'
import { businessName, planAllows } from './server'
import { sendCrmText } from './messaging'
import {
  NO_FAILURE, expiryFromMonths, fillReminder, isIsoDate, maintenanceReminderDue, reminderFailed, reminderHours, todayIn, warrantyReminderDue, addDays,
} from './warranty-dates'
import { newContact } from '../outgoing-webhooks'
import { takeTurns } from '@/lib/take-turns'
import { likeText, orValue } from '@/lib/pg-filter'
import { toLatinDigits } from '@/lib/bot-text'

type Body = Record<string, unknown>

export const WARRANTY_COLUMNS = 'id, contact_id, product_name, serial_number, purchase_date, starts_on, expires_on, status, source, registration_page_id, instance_id, remind_days_before, reminder_sent_at, reminder_error, reminder_retry_at, notes, created_at, updated_at, contacts(id, name, phone)'
export const MAINTENANCE_COLUMNS = 'id, contact_id, warranty_id, instance_id, title, interval_months, next_due_on, last_done_on, ends_on, remind_days_before, reminder_sent_for, reminder_error, reminder_retry_at, is_active, notes, created_at, updated_at, contacts(id, name, phone), warranties(id, product_name)'
export const PAGE_COLUMNS = 'id, slug, title, product_name, warranty_months, ask_serial, serial_mode, welcome_message, instance_id, tag, is_active, registrations, created_at, updated_at'

/** ?page=&limit= of the lists (50 rows a page). */
export function pageOf(req: { query: Partial<Record<string, string | string[]>> }) {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || ''), 10) || 50, 1), 200)
  const page = Math.max(parseInt(String(req.query.page || ''), 10) || 1, 1)
  return { page, limit, from: (page - 1) * limit, to: page * limit - 1 }
}

/** .or() filter for what was typed in the search box: product, serial number, customer's name or number (column record_text, migration 575). */
export function recordSearch(q: unknown): string | null {
  const text = toLatinDigits(String(q || '')).trim().replace(/\s+/g, ' ').slice(0, 100)
  if (!text) return null
  // "+20 100 123" and "0100 123" find 20100123…
  const digits = /^[+\d\s().-]+$/.test(text) ? text.replace(/\D/g, '').replace(/^0+/, '') : ''
  return [text, digits.length >= 4 && digits !== text ? digits : ''].filter(Boolean).map(v => `record_text.ilike.${orValue(`%${likeText(v)}%`)}`).join(',')
}

/** Today's date in the account's time zone. */
export async function accountToday(ownerId: string): Promise<string> {
  const { data } = await supabaseAdmin().from('users').select('timezone').eq('id', ownerId).maybeSingle()
  return todayIn((data as { timezone?: string } | null)?.timezone)
}
const s = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; field: string }
const bad = (field: string, error: string): { ok: false; error: string; field: string } => ({ ok: false, error, field })

/**
 * Warranty create / update body. Expiry comes from `expires_on`, or from
 * `months` after `starts_on` (default: purchase date, else today).
 */
export function parseWarrantyInput(body: Body, opts: { partial: boolean; today: string }): Parsed<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const has = (k: string) => body[k] !== undefined
  if (!opts.partial || has('contact_id')) {
    if (!uuid(body.contact_id)) return bad('contact_id', 'contact_id required')
    out.contact_id = body.contact_id
  }
  if (!opts.partial || has('product_name')) {
    const p = s(body.product_name, 160)
    if (!p) return bad('product_name', 'product_name required')
    out.product_name = p
  }
  if (has('serial_number')) out.serial_number = s(body.serial_number, 120)
  if (has('notes')) out.notes = s(body.notes, 2000)
  if (has('purchase_date')) {
    if (body.purchase_date !== null && body.purchase_date !== '' && !isIsoDate(body.purchase_date)) return bad('purchase_date', 'Invalid purchase_date')
    out.purchase_date = body.purchase_date || null
  }
  if (has('starts_on')) {
    if (!isIsoDate(body.starts_on)) return bad('starts_on', 'Invalid starts_on')
    out.starts_on = body.starts_on
  }
  if (has('remind_days_before')) {
    const n = int(body.remind_days_before, 0, 365)
    if (n === null) return bad('remind_days_before', 'remind_days_before must be 0–365')
    out.remind_days_before = n
  }
  if (has('status')) {
    if (body.status !== 'active' && body.status !== 'void') return bad('status', 'Invalid status')
    out.status = body.status
  }
  if (has('instance_id')) out.instance_id = uuid(body.instance_id) ? body.instance_id : null
  if (!opts.partial && !out.starts_on) out.starts_on = (out.purchase_date as string | null) || opts.today
  if (has('expires_on') && body.expires_on) {
    if (!isIsoDate(body.expires_on)) return bad('expires_on', 'Invalid expires_on')
    out.expires_on = body.expires_on
  } else if (has('months') && body.months !== null && body.months !== '') {
    const m = int(body.months, 1, 240)
    if (m === null) return bad('months', 'months must be 1–240')
    if (!out.starts_on && opts.partial) return bad('starts_on', 'starts_on required with months')
    out.expires_on = expiryFromMonths(out.starts_on as string, m)
  } else if (!opts.partial) {
    return bad('expires_on', 'expires_on or months required')
  }
  if (out.starts_on && out.expires_on && (out.expires_on as string) < (out.starts_on as string)) return bad('expires_on', 'expires_on is before starts_on')
  return { ok: true, value: out }
}

/** Maintenance plan create / update body. */
export function parseMaintenanceInput(body: Body, opts: { partial: boolean }): Parsed<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const has = (k: string) => body[k] !== undefined
  if (!opts.partial || has('contact_id')) {
    if (!uuid(body.contact_id)) return bad('contact_id', 'contact_id required')
    out.contact_id = body.contact_id
  }
  if (!opts.partial || has('title')) {
    const t = s(body.title, 160)
    if (!t) return bad('title', 'title required')
    out.title = t
  }
  if (!opts.partial || has('interval_months')) {
    const n = int(body.interval_months, 1, 60)
    if (n === null) return bad('interval_months', 'interval_months must be 1–60')
    out.interval_months = n
  }
  if (!opts.partial || has('next_due_on')) {
    if (!isIsoDate(body.next_due_on)) return bad('next_due_on', 'Invalid next_due_on')
    out.next_due_on = body.next_due_on
  }
  if (has('ends_on')) {
    if (body.ends_on !== null && body.ends_on !== '' && !isIsoDate(body.ends_on)) return bad('ends_on', 'Invalid ends_on')
    out.ends_on = body.ends_on || null
  }
  if (has('remind_days_before')) {
    const n = int(body.remind_days_before, 0, 120)
    if (n === null) return bad('remind_days_before', 'remind_days_before must be 0–120')
    out.remind_days_before = n
  }
  if (has('warranty_id')) out.warranty_id = uuid(body.warranty_id) ? body.warranty_id : null
  if (has('instance_id')) out.instance_id = uuid(body.instance_id) ? body.instance_id : null
  if (has('is_active')) out.is_active = body.is_active !== false
  if (has('notes')) out.notes = s(body.notes, 2000)
  return { ok: true, value: out }
}

/** Registration page create / update body. */
export function parsePageInput(body: Body, opts: { partial: boolean }): Parsed<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const has = (k: string) => body[k] !== undefined
  if (!opts.partial || has('slug')) {
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : ''
    if (!/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/.test(slug)) return bad('slug', 'Use 3–60 lowercase letters, numbers and dashes')
    out.slug = slug
  }
  if (!opts.partial || has('title')) {
    const t = s(body.title, 120)
    if (!t) return bad('title', 'title required')
    out.title = t
  }
  if (!opts.partial || has('product_name')) {
    const p = s(body.product_name, 160)
    if (!p) return bad('product_name', 'product_name required')
    out.product_name = p
  }
  if (!opts.partial || has('warranty_months')) {
    const n = int(body.warranty_months ?? 12, 1, 240)
    if (n === null) return bad('warranty_months', 'warranty_months must be 1–240')
    out.warranty_months = n
  }
  if (has('ask_serial')) out.ask_serial = body.ask_serial !== false
  if (has('welcome_message')) out.welcome_message = s(body.welcome_message, 1000)
  if (has('instance_id')) out.instance_id = uuid(body.instance_id) ? body.instance_id : null
  if (has('tag')) out.tag = s(body.tag, 50)
  if (has('is_active')) out.is_active = body.is_active !== false
  return { ok: true, value: out }
}

/** A link that belongs, or once belonged, to another registration page (labels with it may be on sold boxes). */
export async function pageSlugTaken(slug: string, exceptId?: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('warranty_registration_pages').select('id').contains('old_slugs', [slug]).limit(2)
  return ((data || []) as { id: string }[]).some(p => p.id !== exceptId)
}

/** Printed labels of a page that customers may still scan. */
export async function pageLabels(pageId: string): Promise<number> {
  const { count, error } = await supabaseAdmin().from('warranty_serials').select('id', { count: 'exact', head: true }).eq('page_id', pageId).neq('status', 'void')
  if (error) throw error
  return count || 0
}

/** Digits of an international phone number, or null (8–15 digits, E.164). */
export function normalizePhone(v: unknown): string | null {
  if (typeof v !== 'string') return null
  let d = toLatinDigits(v).replace(/[^\d+]/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  d = d.replace(/\D/g, '')
  return d.length >= 8 && d.length <= 15 && !d.startsWith('0') ? d : null
}

/**
 * Contact of `phone` for an account: existing one (tag added), else a new one
 * within the plan's contact limit (with the columns in `added`). Returns null
 * when the limit is reached.
 */
export async function upsertContactForRegistration(ownerId: string, phone: string, name: string, tag: string | null, added: Record<string, unknown> = {}): Promise<{ id: string; created: boolean } | null> {
  const db = supabaseAdmin()
  const { data: found } = await db.from('contacts').select('id, name, tags').eq('user_id', ownerId).in('phone', phoneVariants(phone)).limit(1)
  const hit = found?.[0] as { id: string; name: string | null; tags: string[] | null } | undefined
  if (hit) {
    const patch: Record<string, unknown> = {}
    if (tag && !(hit.tags || []).includes(tag)) patch.tags = [...(hit.tags || []), tag]
    if (!hit.name && name) patch.name = name
    if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', hit.id)
    return { id: hit.id, created: false }
  }
  const limit = await checkPlanLimit(ownerId, 'contacts')
  if (!limit.allowed) return null
  const { data, error } = await db.from('contacts').insert({ user_id: ownerId, phone, name, tags: tag ? [tag] : [], ...added }).select('id').single()
  if (error) {
    // Lost a race with another insert of the same phone: use that row.
    const { data: again } = await db.from('contacts').select('id').eq('user_id', ownerId).eq('phone', phone).limit(1)
    if (again?.[0]) return { id: again[0].id, created: false }
    throw error
  }
  await newContact(ownerId, { id: data.id, phone, name, tags: tag ? [tag] : [] }, 'warranty')
  return { id: data.id, created: true }
}

// ── Reminder texts ───────────────────────────────────────────────────────────
type Lang = 'en' | 'ar' | 'fr' | 'tr'
const WARRANTY_TEXT: Record<Lang, string> = {
  en: 'Hello {{name}} 👋\nYour warranty for {{product}} ends on {{date}}.\nWould you like to extend it so you stay covered? Reply to this message and we will help you.',
  ar: 'مرحبًا {{name}} 👋\nينتهي ضمان {{product}} في {{date}}.\nهل ترغب في تمديده لتبقى مشمولًا بالضمان؟ رُدّ على هذه الرسالة وسنساعدك.',
  fr: 'Bonjour {{name}} 👋\nLa garantie de votre {{product}} se termine le {{date}}.\nSouhaitez-vous la prolonger pour rester couvert ? Répondez à ce message et nous vous aiderons.',
  tr: 'Merhaba {{name}} 👋\n{{product}} garantiniz {{date}} tarihinde sona eriyor.\nKapsamda kalmak için uzatmak ister misiniz? Bu mesaja yanıt verin, size yardımcı olalım.',
}
const MAINTENANCE_TEXT: Record<Lang, string> = {
  en: 'Hello {{name}} 👋\nYour scheduled maintenance for {{product}} is due on {{date}}.\nReply to this message to book a convenient time.',
  ar: 'مرحبًا {{name}} 👋\nموعد الصيانة الدورية لـ {{product}} في {{date}}.\nرُدّ على هذه الرسالة لحجز الموعد المناسب لك.',
  fr: 'Bonjour {{name}} 👋\nL’entretien prévu de votre {{product}} est dû le {{date}}.\nRépondez à ce message pour réserver un créneau.',
  tr: 'Merhaba {{name}} 👋\n{{product}} için planlı bakımınızın tarihi {{date}}.\nUygun bir zaman ayarlamak için bu mesaja yanıt verin.',
}

const langOf = (v: unknown): Lang => (v === 'ar' || v === 'fr' || v === 'tr' ? v : 'en')

/** A date as it is written in the messages ("23 December 2026"). */
export function messageDate(iso: string, language: unknown): string {
  const lang = langOf(language)
  try {
    const [y, m, d] = iso.split('-').map(Number)
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d)))
  } catch { return iso }
}

/** Values of the approved template: customer, product or plan, date, business. */
export const reminderParams = (lang: unknown, name: string | null | undefined, product: string, date: string, business: string) =>
  [name || '', product, messageDate(date, lang), business]

/** Reminder text for one customer (account text when set, else the built-in one). */
export function reminderText(kind: 'warranty' | 'maintenance', custom: string | null | undefined, lang: unknown, vars: { name?: string | null; product: string; date: string }): string {
  const l = langOf(lang)
  const base = custom && custom.trim() ? custom : (kind === 'warranty' ? WARRANTY_TEXT : MAINTENANCE_TEXT)[l]
  const fallbackName = { en: 'there', ar: 'عميلنا العزيز', fr: '', tr: '' }[l]
  return fillReminder(base, { name: vars.name || fallbackName, product: vars.product, date: messageDate(vars.date, l) }).replace(/ {2,}/g, ' ')
}

interface OwnerCtx { allowed: boolean; lang: Lang; today: string; daytime: boolean; warrantyText: string | null; maintenanceText: string | null; business: string }

async function ownerContext(ownerId: string, now: Date): Promise<OwnerCtx> {
  const db = supabaseAdmin()
  const [suspended, plan, { data: u }, { data: st }, business] = await Promise.all([
    isAccountSuspended(ownerId),
    getUserPlan(ownerId),
    db.from('users').select('language, timezone').eq('id', ownerId).maybeSingle(),
    db.from('helpdesk_settings').select('warranty_reminder_text, maintenance_reminder_text').eq('user_id', ownerId).maybeSingle(),
    businessName(ownerId),
  ])
  const user = u as { language?: string; timezone?: string } | null
  const texts = st as { warranty_reminder_text?: string | null; maintenance_reminder_text?: string | null } | null
  return {
    allowed: !suspended && planAllows(plan, 'allow_warranties'),
    lang: langOf(user?.language),
    today: todayIn(user?.timezone, now),
    daytime: reminderHours(user?.timezone, now),
    warrantyText: texts?.warranty_reminder_text || null,
    maintenanceText: texts?.maintenance_reminder_text || null,
    business,
  }
}

export type ReminderKind = 'warranty' | 'maintenance'
const TABLE = { warranty: 'warranties', maintenance: 'maintenance_plans' } as const
const REMINDER_COLUMNS = {
  warranty: 'id, user_id, contact_id, instance_id, product_name, expires_on, remind_days_before, reminder_sent_at, reminder_failed_at, status, contacts(name, phone)',
  maintenance: 'id, user_id, contact_id, instance_id, title, next_due_on, ends_on, remind_days_before, reminder_sent_for, reminder_failed_at, is_active, contacts(name, phone)',
} as const

/** Sends one reminder and stores what became of it. */
async function sendReminder(kind: ReminderKind, r: Record<string, any>, ctx: OwnerCtx, now: Date, sentBy?: string): Promise<{ ok: boolean; error?: string }> {
  const contact = (Array.isArray(r.contacts) ? r.contacts[0] : r.contacts) as { name?: string; phone?: string } | null
  const [product, date] = kind === 'warranty' ? [r.product_name, r.expires_on] : [r.title, r.next_due_on]
  const sent = contact?.phone ? await sendCrmText({
    ownerId: r.user_id, to: contact.phone, instanceId: r.instance_id, contactId: r.contact_id, sentBy,
    text: reminderText(kind, kind === 'warranty' ? ctx.warrantyText : ctx.maintenanceText, ctx.lang, { name: contact.name, product, date }),
    messageKind: { kind: kind === 'warranty' ? 'support_warranty_reminder' : 'support_maintenance_reminder', params: reminderParams(ctx.lang, contact.name, product, date, ctx.business) },
  }) : { ok: false, error: 'no_phone' }
  const result = sent.ok
    ? { ...NO_FAILURE, ...(kind === 'warranty' ? { reminder_sent_at: now.toISOString() } : { reminder_sent_for: date }) }
    : reminderFailed(sent.error, r.reminder_failed_at, now)
  // A date changed meanwhile has its own reminder.
  const { error } = await supabaseAdmin().from(TABLE[kind]).update({ ...result, updated_at: now.toISOString() })
    .eq('id', r.id).eq(kind === 'warranty' ? 'expires_on' : 'next_due_on', date)
  if (error) console.error('[warranties] reminder result not stored:', error.message)
  return { ok: sent.ok, error: sent.ok ? undefined : sent.error || 'send_failed' }
}

/** "Send again" of a person: now, at any hour. null = no such row. */
export async function remindNow(kind: ReminderKind, ownerId: string, id: string, actorId: string): Promise<{ ok: boolean; error?: string } | null> {
  const now = new Date()
  const { data, error } = await supabaseAdmin().from(TABLE[kind]).select(REMINDER_COLUMNS[kind]).eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return data && sendReminder(kind, data, await ownerContext(ownerId, now), now, actorId)
}

/**
 * Send due warranty-expiry and maintenance reminders (cron, every few
 * minutes; customers get them during the day). Each reminder is sent once; at
 * most `batch` per kind per run.
 */
export async function runWarrantyReminders(now: Date, opts: { batch?: number; deadlineMs?: number } = {}): Promise<{ warranties: number; maintenance: number }> {
  const db = supabaseAdmin()
  const batch = opts.batch ?? 60
  const deadline = Date.now() + (opts.deadlineMs ?? 18_000)
  const utcToday = todayIn('UTC', now)
  const owners = new Map<string, OwnerCtx>()
  const sent = { warranty: 0, maintenance: 0 }
  const open = `reminder_failed_at.is.null,reminder_retry_at.lte.${now.toISOString()}`

  const queries = {
    warranty: db.from('warranties').select(REMINDER_COLUMNS.warranty)
      .eq('status', 'active').is('reminder_sent_at', null).gt('remind_days_before', 0)
      .gte('expires_on', addDays(utcToday, -1)).lte('remind_on', addDays(utcToday, 1)).or(open) // ±1 day: time zones
      .order('reminder_tried_at', { ascending: true, nullsFirst: true }).order('expires_on', { ascending: true }).limit(batch * 4),
    maintenance: db.from('maintenance_plans').select(REMINDER_COLUMNS.maintenance)
      .eq('is_active', true).gt('remind_days_before', 0)
      .gte('next_due_on', addDays(utcToday, -2)).lte('remind_on', addDays(utcToday, 1)).or(open)
      .order('reminder_tried_at', { ascending: true, nullsFirst: true }).order('next_due_on', { ascending: true }).limit(batch * 4),
  }
  for (const kind of ['warranty', 'maintenance'] as const) {
    const { data, error } = await queries[kind]
    if (error && !isMissingDbObject(error)) console.error(`[warranties] ${kind} query failed:`, error.message)
    for (const r of takeTurns((data || []) as Record<string, any>[], x => x.user_id)) {
      if (sent[kind] >= batch || Date.now() > deadline) break
      if (!owners.has(r.user_id)) owners.set(r.user_id, await ownerContext(r.user_id, now))
      const ctx = owners.get(r.user_id)!
      // Back of the queue, whatever comes of it.
      await db.from(TABLE[kind]).update({ reminder_tried_at: now.toISOString() }).eq('id', r.id)
      const due = kind === 'warranty' ? warrantyReminderDue(r as never, ctx.today) : maintenanceReminderDue(r as never, ctx.today)
      if (!ctx.allowed || !ctx.daytime || !due) continue
      if ((await sendReminder(kind, r, ctx, now)).ok) sent[kind]++
    }
  }
  return { warranties: sent.warranty, maintenance: sent.maintenance }
}

// ── Public QR registration page ─────────────────────────────────────────────
export interface PublicRegistrationPage {
  slug: string
  title: string
  product_name: string
  warranty_months: number
  ask_serial: boolean
  business_name: string
}

/** A live registration page (active, owner's plan includes warranties) or null. */
export async function loadRegistrationPage(slug: string): Promise<(PublicRegistrationPage & { id: string; user_id: string; instance_id: string | null; tag: string | null; welcome_message: string | null }) | null> {
  const clean = String(slug || '').trim().toLowerCase()
  if (!/^[a-z0-9-]{3,60}$/.test(clean)) return null
  const db = supabaseAdmin()
  const live = () => db.from('warranty_registration_pages').select('*').eq('is_active', true)
  let { data, error } = await live().ilike('slug', clean).maybeSingle()
  // The page's link was changed after its labels were printed.
  if (!data && !error) ({ data, error } = await live().contains('old_slugs', [clean]).limit(1).maybeSingle())
  if (error) {
    if (!isMissingDbObject(error)) console.error('[warranty-page] load failed:', error.message)
    return null
  }
  if (!data) return null
  const plan = await getUserPlan(data.user_id)
  if (!planAllows(plan, 'allow_warranties')) return null
  const { data: owner } = await db.from('users').select('name').eq('id', data.user_id).maybeSingle()
  return {
    id: data.id, user_id: data.user_id, instance_id: data.instance_id, tag: data.tag, welcome_message: data.welcome_message,
    slug: data.slug, title: data.title, product_name: data.product_name, warranty_months: data.warranty_months,
    // A page that checks the printed serial always asks for it.
    ask_serial: data.ask_serial !== false || data.serial_mode === 'validated', business_name: (owner as { name?: string } | null)?.name || '',
  }
}
