// Own delivery (roadmap #63) — server-side data access and workflow.
// Every query is scoped to the account owner (user_id). Pure rules in
// ./core.ts, WhatsApp texts in ./messaging.ts. Orders come from
// lib/commerce (commerce_orders) and lib/crm-qw (crm_orders, COD).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAuth, requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { appBaseUrl } from '@/lib/email'
import { phoneSearch } from '@/lib/security'
import { orderSearch } from '@/lib/commerce/api'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { matchZone, type ZoneLike } from '@/lib/commerce/geo'
import { formatMoney } from '@/lib/commerce/money'
import { canTransition } from '@/lib/commerce/status'
import { CommerceError, correctPayment, updateOrderStatus } from '@/lib/commerce/orders'
import type { OrderStatus } from '@/lib/commerce/constants'
import { uploadCrmFile, signedCrmUrl } from '@/lib/crm-support/crm-storage'
import { insertCodedNotification } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { teamAudience } from '@/lib/team-recipients'
import { applyOrderAction, applyStoreNews } from '@/lib/crm-qw/cod'
import { loadSettings as loadCodSettings } from '@/lib/crm-qw/server'
import { applyAccess, applyCodAccess, codSelect, idsInAccess, recordAccess, type RecordAccess } from '@/lib/governance/scope'
import {
  ACTIVE_STATUSES, CANCEL_ON_ORDER_CANCEL, cancelsWithOrder, COURIER_STATUSES, OPEN_STATUSES, STATUS_TS, courierShouldHear, OTP_MAX_ATTEMPTS, canMove, checkOtp, cleanPhone, codForCodOrder,
  codForCommerce, dayKey, etaMinutes, isLatLng, missingProof, navigationUrl, newLinkToken, newOtp, num, orderStops, otpHash,
  pickCourier, round3, settlementDifference, sha256, signatureSvg, telUrl, validTz, whatsappUrl, cashByCurrency, cashSummary,
  type CashJob, type FailureReason, type JobStatus, type LatLng,
} from './core'
import { REASON_TEXT, fmtEta, langOf, render, sendWhatsApp } from './messaging'

export type DB = ReturnType<typeof supabaseAdmin>
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

// ── Errors ────────────────────────────────────────────────────────────────────

export class NotMigrated extends Error { constructor() { super('not_migrated') } }
export class DeliveryError extends Error {
  constructor(public code: string, message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message) }
}

export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Delivery is not set up on this server yet', code: 'not_migrated' })
  if (e instanceof DeliveryError) return res.status(e.status).json({ error: e.message, code: e.code, ...e.extra })
  if (isMissingDbObject(e)) return res.status(503).json({ error: 'Delivery is not set up on this server yet', code: 'not_migrated' })
  console.error('[delivery] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const str = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max)

// ── Plan access ───────────────────────────────────────────────────────────────

export interface Access { delivery: boolean; maxCouriers: number }

/** allow_delivery / max_couriers (migration 260). No Free plan configured at all → not limited. */
export async function planAccess(userId: string): Promise<Access> {
  const plan = await getUserPlanOrThrow(userId)
  if (!plan) return { delivery: true, maxCouriers: -1 }
  const on = plan.allow_delivery === true
  const n = parseInt(String(plan.max_couriers ?? ''), 10)
  return { delivery: on, maxCouriers: on ? (Number.isFinite(n) ? n : 0) : 0 }
}
export const underLimit = (limit: number, current: number) => limit < 0 || current < limit

export const PLAN_ERROR = { error: 'Your plan does not include delivery management', code: 'plan_feature', feature: 'allow_delivery', upgrade_required: true } as const

/** access: what the plan includes; records: what the person may see. */
export interface Ctx { user: JWTPayload; db: DB; access: Access; records: RecordAccess; ownerId: string; actorId: string }

/** requireMemberAccess('delivery') + allow_delivery. Writes the error response and returns null when refused. */
export async function requireDelivery(req: NextApiRequest, res: NextApiResponse, opts: { write?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'delivery', opts)
  if (!user) return null
  let access: Access, records: RecordAccess
  try { [access, records] = await Promise.all([planAccess(user.userId), recordAccess(user)]) } catch (e) {
    console.error('[delivery] plan or access lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  if (!access.delivery) { res.status(403).json(PLAN_ERROR); return null }
  return { user, db: supabaseAdmin(), access, records, ownerId: user.userId, actorId: user.actualUserId || user.userId }
}

/** Owner or team admin (settlements, courier links). */
export const isManager = (user: JWTPayload) => !user.actualUserId || user.memberRole === 'admin'

// ── Settings ──────────────────────────────────────────────────────────────────

export interface Settings {
  /** timezone_chosen: false = nobody chose one here; `timezone` is then the account's, or UTC. */
  user_id: string; timezone: string; timezone_chosen: boolean; instance_id: string | null
  require_photo: boolean; require_signature: boolean; require_otp: boolean
  notify_on_the_way: boolean; notify_failed: boolean
  minutes_per_stop: number; avg_speed_kmh: number
  auto_assign_by_zone: boolean; sync_commerce_status: boolean
  messages: Record<string, Record<string, string>>
}

export function defaultSettings(userId: string): Settings {
  return {
    user_id: userId, timezone: 'UTC', timezone_chosen: false, instance_id: null, require_photo: false, require_signature: false, require_otp: false,
    notify_on_the_way: true, notify_failed: true, minutes_per_stop: 20, avg_speed_kmh: 25, auto_assign_by_zone: true,
    sync_commerce_status: true, messages: {},
  }
}

export async function getSettings(db: DB, ownerId: string): Promise<Settings> {
  const row = check(await db.from('delivery_settings').select('*').eq('user_id', ownerId).maybeSingle()) as Row | null
  const d = defaultSettings(ownerId)
  if (!row?.timezone) {
    const account = check(await db.from('users').select('timezone').eq('id', ownerId).maybeSingle()) as Row | null
    d.timezone = validTz(account?.timezone)
  }
  if (!row) return d
  return { ...d, ...row, timezone: row.timezone ? validTz(row.timezone) : d.timezone, timezone_chosen: !!row.timezone, messages: row.messages && typeof row.messages === 'object' ? row.messages : {} }
}

const clampInt = (v: unknown, min: number, max: number, d: number) => { const n = Math.round(num(v, d)); return Math.min(max, Math.max(min, n)) }

export async function saveSettings(db: DB, ownerId: string, b: Row): Promise<Settings> {
  const cur = await getSettings(db, ownerId)
  const bool = (k: keyof Settings) => (typeof b[k] === 'boolean' ? b[k] : cur[k])
  let instanceId = cur.instance_id
  if (b.instance_id !== undefined) {
    instanceId = null
    if (isUuid(b.instance_id)) {
      const own = check(await db.from('whatsapp_instances').select('id').eq('id', b.instance_id).eq('user_id', ownerId).maybeSingle())
      if (own) instanceId = b.instance_id
    }
  }
  const messages: Record<string, Record<string, string>> = {}
  const src = b.messages && typeof b.messages === 'object' ? b.messages : cur.messages
  for (const key of ['on_the_way', 'otp', 'failed']) {
    const per = src?.[key]
    if (!per || typeof per !== 'object') continue
    for (const l of ['en', 'ar', 'fr', 'tr']) {
      const v = str(per[l], 1000)
      if (v) (messages[key] ||= {})[l] = v
    }
  }
  const row = {
    user_id: ownerId,
    timezone: b.timezone !== undefined ? validTz(b.timezone) : cur.timezone_chosen ? cur.timezone : null,
    instance_id: instanceId,
    require_photo: bool('require_photo'), require_signature: bool('require_signature'), require_otp: bool('require_otp'),
    notify_on_the_way: bool('notify_on_the_way'), notify_failed: bool('notify_failed'),
    minutes_per_stop: b.minutes_per_stop !== undefined ? clampInt(b.minutes_per_stop, 1, 240, 20) : cur.minutes_per_stop,
    avg_speed_kmh: b.avg_speed_kmh !== undefined ? clampInt(b.avg_speed_kmh, 5, 120, 25) : cur.avg_speed_kmh,
    auto_assign_by_zone: bool('auto_assign_by_zone'), sync_commerce_status: bool('sync_commerce_status'),
    messages, updated_at: new Date().toISOString(),
  }
  check(await db.from('delivery_settings').upsert(row, { onConflict: 'user_id' }))
  return getSettings(db, ownerId)
}

// ── Couriers ──────────────────────────────────────────────────────────────────

export const courierLinkUrl = (token: string) => `${appBaseUrl()}/d/${token}`
export const trackUrl = (token: string) => `${appBaseUrl()}/t/d/${token}`

export function courierOut(c: Row) {
  return {
    id: c.id, name: c.name, phone: c.phone, vehicle: c.vehicle || null, zone_ids: c.zone_ids || [], language: c.language || 'ar',
    is_active: c.is_active !== false, member_user_id: c.member_user_id || null,
    has_link: !!c.link_token_hash, link_hint: c.link_hint || null, link_created_at: c.link_created_at || null,
    last_lat: c.last_lat ?? null, last_lng: c.last_lng ?? null, last_seen_at: c.last_seen_at || null,
    created_at: c.created_at,
  }
}

async function cleanZoneIds(db: DB, ownerId: string, v: unknown): Promise<string[]> {
  const ids = Array.isArray(v) ? [...new Set(v.filter(isUuid))].slice(0, 50) : []
  if (!ids.length) return []
  const rows = check(await db.from('commerce_delivery_zones').select('id').eq('user_id', ownerId).in('id', ids)) as Row[] | null
  return (rows || []).map(r => r.id)
}

/** A team member of this account (or the owner) who can be a courier. */
async function validMember(db: DB, ownerId: string, v: unknown): Promise<string | null> {
  if (!isUuid(v)) return null
  if (v === ownerId) return v
  const { data } = await db.from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', v).eq('status', 'active').limit(1)
  return data && data.length ? v : null
}

export async function createCourier(ctx: Ctx, b: Row) {
  const { db, ownerId } = ctx
  const name = str(b.name, 80)
  const phone = cleanPhone(b.phone)
  const fields = [!name && 'name', !phone && 'phone'].filter(Boolean)
  if (fields.length) throw new DeliveryError('invalid_fields', 'Name and a valid phone number are required', 400, { fields })
  const { count } = await db.from('delivery_couriers').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('is_active', true)
  if (!underLimit(ctx.access.maxCouriers, count || 0)) throw new DeliveryError('plan_limit', `Your plan allows ${ctx.access.maxCouriers} active couriers`, 403, { limit: ctx.access.maxCouriers, upgrade_required: true })
  const row = {
    user_id: ownerId, name, phone, vehicle: str(b.vehicle, 60) || null, zone_ids: await cleanZoneIds(db, ownerId, b.zone_ids),
    language: langOf(b.language), member_user_id: await validMember(db, ownerId, b.member_user_id), is_active: true,
  }
  const r = await db.from('delivery_couriers').insert(row).select('*').single()
  if ((r.error as Row | null)?.code === '23505') throw new DeliveryError('member_taken', 'This team member is already a courier', 409)
  return courierOut(check(r) as Row)
}

export async function updateCourier(ctx: Ctx, id: string, b: Row) {
  const { db, ownerId } = ctx
  const cur = check(await db.from('delivery_couriers').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()) as Row | null
  if (!cur) throw new DeliveryError('not_found', 'Courier not found', 404)
  const patch: Row = { updated_at: new Date().toISOString() }
  if (b.name !== undefined) { const n = str(b.name, 80); if (!n) throw new DeliveryError('invalid_fields', 'Name is required', 400, { fields: ['name'] }); patch.name = n }
  if (b.phone !== undefined) { const p = cleanPhone(b.phone); if (!p) throw new DeliveryError('invalid_fields', 'Enter a valid phone number', 400, { fields: ['phone'] }); patch.phone = p }
  if (b.vehicle !== undefined) patch.vehicle = str(b.vehicle, 60) || null
  if (b.language !== undefined) patch.language = langOf(b.language)
  if (b.zone_ids !== undefined) patch.zone_ids = await cleanZoneIds(db, ownerId, b.zone_ids)
  if (b.member_user_id !== undefined) patch.member_user_id = await validMember(db, ownerId, b.member_user_id)
  if (typeof b.is_active === 'boolean' && b.is_active !== cur.is_active) {
    if (b.is_active) {
      const { count } = await db.from('delivery_couriers').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('is_active', true)
      if (!underLimit(ctx.access.maxCouriers, count || 0)) throw new DeliveryError('plan_limit', `Your plan allows ${ctx.access.maxCouriers} active couriers`, 403, { limit: ctx.access.maxCouriers, upgrade_required: true })
    } else {
      patch.link_token_hash = null; patch.link_hint = null
    }
    patch.is_active = b.is_active
  }
  const r = await db.from('delivery_couriers').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single()
  if ((r.error as Row | null)?.code === '23505') throw new DeliveryError('member_taken', 'This team member is already a courier', 409)
  return courierOut(check(r) as Row)
}

/** New secret link (the old one stops working). Optionally sent to the courier on WhatsApp. */
export async function rotateCourierLink(ctx: Ctx, id: string, opts: { send?: boolean } = {}) {
  const { db, ownerId } = ctx
  const c = check(await db.from('delivery_couriers').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()) as Row | null
  if (!c) throw new DeliveryError('not_found', 'Courier not found', 404)
  if (!c.is_active) throw new DeliveryError('inactive', 'Activate the courier first', 409)
  const token = newLinkToken()
  check(await db.from('delivery_couriers').update({ link_token_hash: sha256(token), link_hint: token.slice(-4), link_created_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId))
  const url = courierLinkUrl(token)
  let sent: { ok: boolean; error?: string } | null = null
  if (opts.send) {
    const settings = await getSettings(db, ownerId)
    const store = await storeName(db, ownerId)
    const lang = langOf(c.language)
    sent = await sendWhatsApp({ userId: ownerId, phone: c.phone, text: render('courier_link', lang, { name: c.name, store, link: url }), instanceId: settings.instance_id, sentBy: ctx.actorId,
      messageKind: { kind: 'delivery_courier_link', params: [c.name || '', store || 'WABEK', url] } })
  }
  return { url, sent }
}

async function storeName(db: DB, ownerId: string): Promise<string> {
  try { const s = await getCommerceSettings(ownerId, db); if (s.store_name) return s.store_name } catch { /* fall back */ }
  const { data } = await db.from('users').select('name').eq('id', ownerId).maybeSingle()
  return String((data as Row | null)?.name || '')
}

/** Active courier behind a secret link token. */
export async function courierByToken(db: DB, token: string): Promise<Row | null> {
  const r = await db.from('delivery_couriers').select('*').eq('link_token_hash', sha256(token)).eq('is_active', true).maybeSingle()
  return check(r) as Row | null
}

/** The signed-in person's courier profile (team member or owner) in their account. */
export async function courierForUser(db: DB, user: JWTPayload): Promise<Row | null> {
  const me = user.actualUserId || user.userId
  const r = await db.from('delivery_couriers').select('*').eq('user_id', user.userId).eq('member_user_id', me).eq('is_active', true).maybeSingle()
  return check(r) as Row | null
}

// ── Orders that can be delivered ──────────────────────────────────────────────

export interface OrderRef { kind: 'commerce' | 'cod'; id: string }

const COMMERCE_READY: OrderStatus[] = ['confirmed', 'paid', 'shipped']
const COD_READY = ['confirmed', 'rescheduled', 'not_required']

async function openJobOrderIds(db: DB, ownerId: string, kind: 'commerce' | 'cod', ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const col = kind === 'commerce' ? 'commerce_order_id' : 'cod_order_id'
  const rows = check(await db.from('delivery_jobs').select(col).eq('user_id', ownerId).in(col, ids).in('status', OPEN_STATUSES)) as Row[] | null
  return new Set((rows || []).map(r => r[col]))
}

/** Orders (of either kind) the person may see: a delivery is shown together with its order. */
async function openOrders(access: RecordAccess, refs: OrderRef[]): Promise<Set<string>> {
  const ids = (kind: OrderRef['kind']) => refs.filter(r => r.kind === kind).map(r => r.id)
  const [commerce, cod] = await Promise.all([idsInAccess(access, 'order', ids('commerce')), idsInAccess(access, 'cod_order', ids('cod'))])
  return new Set([...commerce, ...cod])
}

export async function jobsInAccess<T extends Row>(access: RecordAccess, jobs: T[]): Promise<T[]> {
  if (!access.limited || !jobs.length) return jobs
  const open = await openOrders(access, jobs.map(j => ({ kind: j.commerce_order_id ? 'commerce' : 'cod', id: j.commerce_order_id || j.cod_order_id })))
  return jobs.filter(j => open.has(j.commerce_order_id || j.cod_order_id))
}

/**
 * Orders ready for delivery without an open job, oldest first, and how many
 * there are in all. An order that was sent another way is only found by search.
 */
export async function assignableOrders(db: DB, ownerId: string, q: string, access: RecordAccess, limit = 100) {
  const search = str(q, 60).replace(/[%,()]/g, '')
  const find = orderSearch(search)
  let cq = applyAccess(db.from('commerce_orders').select('id, number, customer_name, customer_phone, status, payment_status, total, amount_paid, currency, address, delivery_zone_id, created_at', { count: 'exact' })
    .eq('user_id', ownerId).in('status', COMMERCE_READY), access, 'order').order('created_at').order('id').limit(limit)
  cq = find ? cq.eq('open_delivery', false).or(find) : cq.eq('ready_for_delivery', true)
  let dq = applyCodAccess(db.from('crm_orders').select(codSelect('id, order_number, customer_name, phone, status, payment_status, total, currency, shipping_address, created_at', access), { count: 'exact' })
    .eq('user_id', ownerId).in('status', COD_READY).eq('open_delivery', false), access).order('created_at').order('id').limit(limit)
  if (search) dq = dq.or(`order_number.ilike.%${search}%,customer_name.ilike.%${search}%,phone.ilike.%${phoneSearch(search) || search}%`)
  const [c, d] = await Promise.all([cq, dq])
  const commerce = (c.error ? (isMissingDbObject(c.error) ? [] : check(c)) : c.data || []) as Row[]
  const cod = (d.error ? (isMissingDbObject(d.error) ? [] : check(d)) : d.data || []) as Row[]
  const out = [
    ...commerce.map(o => ({
      kind: 'commerce' as const, id: o.id, ref: String(o.number), customer_name: o.customer_name, phone: o.customer_phone, status: o.status,
      address: [o.address?.text, o.address?.city].filter(Boolean).join(', ') || null, has_location: isLatLng(o.address?.lat, o.address?.lng),
      zone_id: o.delivery_zone_id || null, cod_amount: codForCommerce(o), total: num(o.total), currency: o.currency, created_at: o.created_at,
    })),
    ...cod.map(o => ({
      kind: 'cod' as const, id: o.id, ref: String(o.order_number || o.id.slice(0, 8)), customer_name: o.customer_name, phone: o.phone, status: o.status,
      address: o.shipping_address || null, has_location: false, zone_id: null, cod_amount: codForCodOrder(o), total: num(o.total),
      currency: o.currency || 'USD', created_at: o.created_at,
    })),
  ]
  out.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  return { orders: out.slice(0, limit), total: (c.count || 0) + (d.count || 0) }
}

/** What a delivery copies from its order. It follows the order until it is delivered (followOrders). */
function orderCopy(kind: OrderRef['kind'], o: Row, zones: ZoneLike[]): Row {
  if (kind === 'commerce') {
    const a = o.address || {}
    return {
      customer_name: o.customer_name, customer_phone: cleanPhone(o.customer_phone), language: langOf(o.language),
      address_text: a.text || null, city: a.city || null, lat: isLatLng(a.lat, a.lng) ? a.lat : null, lng: isLatLng(a.lat, a.lng) ? a.lng : null,
      delivery_zone_id: o.delivery_zone_id || (matchZone(zones, a) as Row | null)?.id || null,
      currency: o.currency || 'USD', cod_amount: codForCommerce(o),
    }
  }
  const text = o.shipping_address ? String(o.shipping_address) : null
  return {
    customer_name: o.customer_name, customer_phone: cleanPhone(o.phone), language: langOf(o.language),
    address_text: text, city: null, lat: null, lng: null,
    delivery_zone_id: text ? (matchZone(zones, { text, city: text.split(',').pop()?.trim() || null }) as Row | null)?.id || null : null,
    currency: o.currency || 'USD', cod_amount: codForCodOrder(o),
  }
}

/** Order → job snapshot (customer, address, cash to collect). */
async function snapshot(db: DB, ownerId: string, ref: OrderRef, zones: ZoneLike[]): Promise<Row | null> {
  if (ref.kind === 'commerce') {
    const o = check(await db.from('commerce_orders').select('*').eq('id', ref.id).eq('user_id', ownerId).maybeSingle()) as Row | null
    if (!o) return null
    if (!COMMERCE_READY.includes(o.status)) throw new DeliveryError('order_not_ready', `Order #${o.number} is ${o.status}`, 409, { ref: String(o.number) })
    return { order_kind: 'commerce', commerce_order_id: o.id, order_ref: String(o.number), contact_id: o.contact_id, instance_id: o.instance_id, ...orderCopy('commerce', o, zones) }
  }
  const o = check(await db.from('crm_orders').select('*').eq('id', ref.id).eq('user_id', ownerId).maybeSingle()) as Row | null
  if (!o) return null
  if (!COD_READY.includes(o.status)) throw new DeliveryError('order_not_ready', `Order ${o.order_number || ''} is ${o.status}`, 409, { ref: String(o.order_number || '') })
  return { order_kind: 'cod', cod_order_id: o.id, order_ref: String(o.order_number || o.id.slice(0, 8)), contact_id: o.contact_id, instance_id: o.instance_id, ...orderCopy('cod', o, zones) }
}

async function loadZones(db: DB, ownerId: string): Promise<ZoneLike[]> {
  const r = await db.from('commerce_delivery_zones').select('*').eq('user_id', ownerId).eq('is_active', true).order('sort_order')
  return (r.error ? [] : r.data || []) as ZoneLike[]
}

async function todayLoad(db: DB, ownerId: string, date: string): Promise<Record<string, number>> {
  const rows = check(await db.from('delivery_jobs').select('courier_id').eq('user_id', ownerId).eq('route_date', date).in('status', ACTIVE_STATUSES)) as Row[] | null
  const load: Record<string, number> = {}
  for (const r of rows || []) if (r.courier_id) load[r.courier_id] = (load[r.courier_id] || 0) + 1
  return load
}

async function logEvent(db: DB, job: Row, type: string, e: { from?: string | null; to?: string | null; actorKind?: string; actorId?: string | null; lat?: number | null; lng?: number | null; details?: Row } = {}) {
  const { error } = await db.from('delivery_job_events').insert({
    user_id: job.user_id, job_id: job.id, type, from_status: e.from || null, to_status: e.to || null, actor_kind: e.actorKind || 'staff',
    actor_id: e.actorId || null, lat: isLatLng(e.lat, e.lng) ? e.lat : null, lng: isLatLng(e.lat, e.lng) ? e.lng : null, details: e.details || {},
  })
  if (error) console.error('[delivery] event insert failed:', error.message)
}

/** Orders planned in one request; the board sends more in groups. */
const MAX_AT_ONCE = 100

/**
 * Create delivery jobs for orders. courier: a courier id, 'auto' (by zone) or
 * null (unassigned). Orders already out for delivery are skipped.
 */
export async function createJobs(ctx: Ctx, p: { orders: OrderRef[]; courier: string | 'auto' | null; routeDate?: string | null; notes?: string | null }) {
  const { db, ownerId } = ctx
  const settings = await getSettings(db, ownerId)
  const date = p.routeDate || dayKey(Date.now(), settings.timezone)
  const couriers = (check(await db.from('delivery_couriers').select('*').eq('user_id', ownerId).eq('is_active', true)) || []) as Row[]
  let fixed: Row | null = null
  if (p.courier && p.courier !== 'auto') {
    fixed = couriers.find(c => c.id === p.courier) || null
    if (!fixed) throw new DeliveryError('courier_not_found', 'Courier not found or inactive', 404)
  }
  const zones = await loadZones(db, ownerId)
  const load = await todayLoad(db, ownerId, date)
  const maxSeq: Record<string, number> = {}
  const created: Row[] = []
  const skipped: { kind: string; id: string; code: string }[] = p.orders.slice(MAX_AT_ONCE).map(o => ({ ...o, code: 'too_many' }))
  const open = await openOrders(ctx.records, p.orders.slice(0, MAX_AT_ONCE))
  for (const ref of p.orders.slice(0, MAX_AT_ONCE)) {
    try {
      const snap = open.has(ref.id) ? await snapshot(db, ownerId, ref, zones) : null
      if (!snap) { skipped.push({ ...ref, code: 'not_found' }); continue }
      const courier = fixed || (p.courier === 'auto' && settings.auto_assign_by_zone !== false ? pickCourier(couriers as never, snap.delivery_zone_id, load) as Row | null : null)
      if (courier) {
        if (maxSeq[courier.id] === undefined) {
          maxSeq[courier.id] = await lastStop(db, courier.id, date)
        }
        maxSeq[courier.id] += 1
        load[courier.id] = (load[courier.id] || 0) + 1
      }
      const now = new Date().toISOString()
      const r = await db.from('delivery_jobs').insert({
        ...snap, user_id: ownerId, courier_id: courier?.id || null, status: courier ? 'assigned' : 'unassigned', route_date: date,
        sequence: courier ? maxSeq[courier.id] : 0, assigned_at: courier ? now : null, notes: str(p.notes, 1000) || null, created_by: ctx.actorId,
      }).select('*').single()
      if ((r.error as Row | null)?.code === '23505') { skipped.push({ ...ref, code: 'already_out' }); continue }
      const job = check(r) as Row
      created.push(job)
      await logEvent(db, job, 'assign', { to: job.status, actorId: ctx.actorId, details: { courier_id: courier?.id || null, auto: !fixed && !!courier } })
    } catch (e) {
      if (e instanceof DeliveryError) { skipped.push({ ...ref, code: e.code }); continue }
      throw e
    }
  }
  await notifyCouriers(db, ownerId, created)
  return { created: created.map(j => jobOut(j)), skipped }
}

/** Members who are couriers get a push + bell notification for new stops. */
async function notifyCouriers(db: DB, ownerId: string, jobs: Row[]) {
  const by: Record<string, Row[]> = {}
  for (const j of jobs) if (j.courier_id && j.status === 'assigned') (by[j.courier_id] ||= []).push(j)
  const ids = Object.keys(by)
  if (!ids.length) return
  const rows = (check(await db.from('delivery_couriers').select('id, member_user_id, name').in('id', ids)) || []) as Row[]
  for (const c of rows) {
    if (!c.member_user_id) continue
    const n = by[c.id].length
    await insertCodedNotification({ userId: c.member_user_id, type: 'info', code: 'delivery_assigned', params: { count: n }, title: `${n} new delivery stop(s)`, body: null, link: '/dashboard/delivery' })
    await sendMobilePush(ownerId, 'delivery_assigned', { count: n }, n === 1 ? { job_id: by[c.id][0].id } : {}, { onlyUserId: c.member_user_id })
  }
}

// ── Job output ────────────────────────────────────────────────────────────────

export function jobOut(j: Row, extra: Row = {}) {
  return {
    id: j.id, status: j.status as JobStatus, order_kind: j.order_kind, order_id: j.commerce_order_id || j.cod_order_id, order_ref: j.order_ref,
    courier_id: j.courier_id || null, route_date: j.route_date, sequence: j.sequence,
    customer_name: j.customer_name, customer_phone: j.customer_phone, language: j.language,
    address_text: j.address_text, city: j.city, lat: j.lat ?? null, lng: j.lng ?? null, delivery_zone_id: j.delivery_zone_id || null,
    currency: j.currency, cod_amount: num(j.cod_amount), cash_collected: j.cash_collected === null || j.cash_collected === undefined ? null : num(j.cash_collected),
    notes: j.notes, failure_reason: j.failure_reason, failure_note: j.failure_note,
    otp_sent_at: j.otp_sent_at || null, otp_verified_at: j.otp_verified_at || null, otp_locked: (j.otp_attempts || 0) >= OTP_MAX_ATTEMPTS,
    has_photo: !!j.photo_path, has_signature: !!j.signature_svg, eta_at: j.eta_at || null, settlement_id: j.settlement_id || null,
    assigned_at: j.assigned_at, picked_up_at: j.picked_up_at, on_the_way_at: j.on_the_way_at, delivered_at: j.delivered_at, failed_at: j.failed_at,
    created_at: j.created_at, updated_at: j.updated_at,
    links: { navigate: navigationUrl(j), call: telUrl(j.customer_phone), whatsapp: whatsappUrl(j.customer_phone), track: trackUrl(j.track_token) },
    ...extra,
  }
}
export type JobOut = ReturnType<typeof jobOut>

export async function getJob(db: DB, ownerId: string, id: string, access: RecordAccess): Promise<Row> {
  if (!isUuid(id)) throw new DeliveryError('not_found', 'Delivery not found', 404)
  const j = check(await db.from('delivery_jobs').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()) as Row | null
  if (!j || !(await jobsInAccess(access, [j])).length) throw new DeliveryError('not_found', 'Delivery not found', 404)
  return j
}

/** Detail with timeline and short-lived proof URLs. */
export async function jobDetail(db: DB, job: Row) {
  const [ev, photo] = await Promise.all([
    db.from('delivery_job_events').select('*').eq('job_id', job.id).order('created_at', { ascending: true }).limit(200),
    job.photo_path ? signedCrmUrl(job.photo_path, 600) : Promise.resolve(null),
  ])
  const events = await Promise.all(((ev.data || []) as Row[]).map(async e => {
    if (e.type !== 'earlier_try') return e
    const { photo_path, ...details } = (e.details || {}) as Row
    return { ...e, details: { ...details, photo_url: photo_path ? await signedCrmUrl(photo_path, 600) : null } }
  }))
  return jobOut(job, { events, photo_url: photo, signature_svg: job.signature_svg || null })
}

// ── Status changes ────────────────────────────────────────────────────────────

export interface Actor { kind: 'staff' | 'courier' | 'api'; id: string | null; courierId?: string | null }

export interface StatusInput { to: JobStatus; reason?: FailureReason | null; note?: string | null; /** Staff: why it is finished without the customer's code. */ withoutCode?: string | null; lat?: number | null; lng?: number | null; notify?: boolean }

/** What a new try starts without: proof, cash and arrival time belong to the try before. */
const NEW_TRY = {
  photo_path: null, signature_svg: null, otp_hash: null, otp_sent_at: null, otp_verified_at: null, otp_attempts: 0,
  cash_collected: null, eta_at: null, picked_up_at: null, on_the_way_at: null,
}

/** Proof and cash of the failed try stay in the timeline. */
async function keepOldProof(db: DB, job: Row) {
  const cash = job.cash_collected === null || job.cash_collected === undefined ? null : num(job.cash_collected)
  if (!job.photo_path && !job.signature_svg && !job.otp_verified_at && cash === null) return
  await logEvent(db, job, 'earlier_try', { actorKind: 'system', details: {
    photo_path: job.photo_path || null, signature_svg: job.signature_svg || null, otp_verified_at: job.otp_verified_at || null, amount: cash, currency: job.currency,
  } })
}

/** The last place on a courier's list of the day, stops carried over from earlier days included. */
async function lastStop(db: DB, courierId: string, date: string): Promise<number> {
  const last = check(await db.from('delivery_jobs').select('sequence').eq('courier_id', courierId)
    .or(`route_date.eq.${date},and(route_date.lt.${date},status.in.(${ACTIVE_STATUSES.join(',')}))`).order('sequence', { ascending: false }).limit(1)) as Row[] | null
  return last?.[0]?.sequence ?? 0
}

/** A retried delivery whose order is already out with another one. */
function takenOr(error: { code?: string; message?: string }): Error {
  if (error.code === '23505') return new DeliveryError('already_out', 'This order already has another delivery', 409)
  return isMissingDbObject(error) ? new NotMigrated() : new Error(error.message || 'db error')
}

/** Moves a job: proof checks, timestamps, order sync, customer message, alerts. */
export async function changeStatus(db: DB, job: Row, input: StatusInput, actor: Actor): Promise<Row> {
  const to = input.to
  if (actor.kind === 'courier' && !COURIER_STATUSES.includes(to)) throw new DeliveryError('forbidden', 'Couriers cannot set this status', 403)
  if (!canMove(job.status, to)) throw new DeliveryError('invalid_transition', `A ${job.status} delivery cannot become ${to}`, 409, { from: job.status, to })
  if (to === 'assigned' && !job.courier_id) throw new DeliveryError('no_courier', 'Choose a courier first', 409)
  if (to === 'failed' && !input.reason) throw new DeliveryError('reason_required', 'Choose why the delivery failed', 400, { fields: ['reason'] })
  const settings = await getSettings(db, job.user_id)
  if (to === 'delivered') {
    const why = actor.kind === 'courier' ? '' : str(input.withoutCode, 500)
    const missing = missingProof(settings, job).filter(m => m !== 'otp' || !why)
    if (missing.length) throw new DeliveryError('proof_missing', 'Proof of delivery is missing', 409, { missing })
  }
  const now = new Date().toISOString()
  const today = dayKey(Date.now(), settings.timezone)
  const patch: Row = { status: to, updated_at: now }
  const ts = STATUS_TS[to]
  if (ts) patch[ts] = now
  if (to === 'failed') { patch.failure_reason = input.reason; patch.failure_note = str(input.note, 500) || null }
  if (to === 'unassigned') { patch.courier_id = null; patch.assigned_at = null }
  if (to === 'assigned' && job.status === 'failed') { patch.failure_reason = null; patch.failure_note = null; patch.route_date = today }
  const again = job.status === 'failed' && (to === 'assigned' || to === 'unassigned')
  if (again) Object.assign(patch, NEW_TRY)
  // A stop of an earlier day counts, with its cash, on the day the courier dealt with it.
  const moved = !!job.route_date && (to === 'delivered' ? job.route_date !== today : COURIER_STATUSES.includes(to) && job.route_date < today)
  if (moved) patch.route_date = today
  if (to === 'on_the_way') patch.eta_at = await computeEta(db, job, settings, input)
  const { data: updated, error } = await db.from('delivery_jobs').update(patch).eq('id', job.id).eq('user_id', job.user_id).eq('status', job.status).select('*').maybeSingle()
  if (error) throw takenOr(error)
  if (!updated) throw new DeliveryError('conflict', 'The delivery changed meanwhile, reload it', 409)
  const j = updated as Row
  if (again) await keepOldProof(db, job)
  await logEvent(db, j, 'status', { from: job.status, to, actorKind: actor.kind, actorId: actor.courierId || actor.id, lat: input.lat, lng: input.lng, details: {
    ...(input.reason ? { reason: input.reason, note: patch.failure_note || null } : to === 'delivered' && settings.require_otp && !job.otp_verified_at ? { without_code: str(input.withoutCode, 500) } : {}),
    ...(moved ? { planned_for: job.route_date } : {}),
  } })
  if (actor.courierId && isLatLng(input.lat, input.lng)) await saveLocation(db, actor.courierId, input.lat!, input.lng!)
  await afterStatus(db, j, job.status, settings, actor, input)
  return j
}

async function computeEta(db: DB, job: Row, s: Settings, input: { lat?: number | null; lng?: number | null }): Promise<string> {
  let from: LatLng | null = isLatLng(input.lat, input.lng) ? { lat: input.lat!, lng: input.lng! } : null
  if (!from && job.courier_id) {
    const c = (check(await db.from('delivery_couriers').select('last_lat, last_lng, last_seen_at').eq('id', job.courier_id).maybeSingle()) || {}) as Row
    if (isLatLng(c.last_lat, c.last_lng) && c.last_seen_at && Date.now() - Date.parse(c.last_seen_at) < 30 * 60_000) from = { lat: c.last_lat, lng: c.last_lng }
  }
  const before = job.courier_id ? (((check(await db.from('delivery_jobs').select('id').eq('courier_id', job.courier_id).eq('route_date', job.route_date)
    .eq('status', 'on_the_way').neq('id', job.id).lt('sequence', job.sequence)) || []) as Row[]).length) : 0
  const min = etaMinutes({ from, to: isLatLng(job.lat, job.lng) ? { lat: job.lat, lng: job.lng } : null, stopsBefore: before, perStop: s.minutes_per_stop, speedKmh: s.avg_speed_kmh })
  return new Date(Date.now() + min * 60_000).toISOString()
}

async function courierName(db: DB, id: string | null): Promise<string> {
  if (!id) return ''
  const { data } = await db.from('delivery_couriers').select('name').eq('id', id).maybeSingle()
  return String((data as Row | null)?.name || '').split(/\s+/)[0] || ''
}

async function afterStatus(db: DB, j: Row, from: JobStatus, s: Settings, actor: Actor, input: StatusInput) {
  const sentBy = actor.kind === 'staff' && actor.id ? actor.id : undefined
  const lang = langOf(j.language)
  const msgVars = { name: j.customer_name || '', number: j.order_ref || '' }
  // Commerce order status follows the delivery (no duplicate customer message:
  // "shipped" stays quiet because the on-the-way message replaces it).
  if (j.order_kind === 'commerce' && s.sync_commerce_status) {
    try {
      const { data: o } = await db.from('commerce_orders').select('status').eq('id', j.commerce_order_id).maybeSingle()
      const st = (o as Row | null)?.status as OrderStatus | undefined
      const actorId = actor.kind === 'staff' ? actor.id : null
      if ((j.status === 'picked_up' || j.status === 'on_the_way') && st && canTransition(st, 'shipped')) {
        await updateOrderStatus(j.user_id, j.commerce_order_id, { to: 'shipped', actorId, notify: false, note: 'delivery' })
      }
      if (j.status === 'delivered') {
        let cur = st
        if (cur && canTransition(cur, 'shipped') && !canTransition(cur, 'delivered')) { await updateOrderStatus(j.user_id, j.commerce_order_id, { to: 'shipped', actorId, notify: false, note: 'delivery' }); cur = 'shipped' }
        if (cur && canTransition(cur, 'delivered')) await updateOrderStatus(j.user_id, j.commerce_order_id, { to: 'delivered', actorId, notify: true, note: 'delivery' })
      }
    } catch (e) { console.error('[delivery] commerce sync:', (e as Error)?.message) }
  }
  if (j.status === 'delivered') await recordCash(db, j, actor)

  if (j.status === 'on_the_way' && s.notify_on_the_way && j.customer_phone && input.notify !== false) {
    const courier = await courierName(db, j.courier_id)
    const text = render('on_the_way', lang, { ...msgVars, courier, eta: j.eta_at ? fmtEta(j.eta_at, lang, s.timezone) : '', link: trackUrl(j.track_token) }, s.messages)
    const r = await sendWhatsApp({ userId: j.user_id, phone: j.customer_phone, text, instanceId: s.instance_id || j.instance_id, contactId: j.contact_id, sentBy,
      messageKind: { kind: 'delivery_on_the_way', params: [msgVars.name, `#${msgVars.number}`, courier || (await storeName(db, j.user_id)), trackUrl(j.track_token)] } })
    await logEvent(db, j, 'message', { to: 'on_the_way', actorKind: 'system', details: { ok: r.ok, error: r.error || null } })
  }
  if (j.status === 'failed') {
    if (s.notify_failed && j.customer_phone && input.notify !== false) {
      const reason = REASON_TEXT[(j.failure_reason as FailureReason) || 'other']?.[lang] || ''
      const r = await sendWhatsApp({ userId: j.user_id, phone: j.customer_phone, text: render('failed', lang, { ...msgVars, reason }, s.messages), instanceId: s.instance_id || j.instance_id, contactId: j.contact_id, sentBy,
        messageKind: { kind: 'delivery_failed', params: [msgVars.name, `#${msgVars.number}`, reason] } })
      await logEvent(db, j, 'message', { to: 'failed', actorKind: 'system', details: { ok: r.ok, error: r.error || null } })
    }
    if (actor.kind === 'courier') await alertTeam(db, j)
  }
  void from
}

const FOLLOWED = ['customer_name', 'customer_phone', 'language', 'address_text', 'city', 'lat', 'lng', 'currency', 'cod_amount'] as const
const ADDRESS = ['address_text', 'city', 'lat', 'lng']

/**
 * The order changed (status, payment, address, total): its delivery follows
 * until it is delivered, and the courier is told. Accounts without delivery
 * (or before its migration) are left alone.
 */
export async function followOrder(ownerId: string, kind: OrderRef['kind'], orderId: string): Promise<void> {
  const db = supabaseAdmin()
  const r = await db.from('delivery_jobs').select('*').eq('user_id', ownerId).eq(kind === 'commerce' ? 'commerce_order_id' : 'cod_order_id', orderId).in('status', CANCEL_ON_ORDER_CANCEL)
  if (r.error && isMissingDbObject(r.error)) return
  await followOrders(db, (check(r) || []) as Row[], { tell: true })
}

/** Brings deliveries of one account in line with their orders. Returns them as they are now, without the cancelled ones. */
async function followOrders(db: DB, jobs: Row[], opts: { tell?: boolean } = {}): Promise<Row[]> {
  const open = jobs.filter(j => cancelsWithOrder(j.status))
  if (!open.length) return jobs
  const ownerId = open[0].user_id
  const load = async (table: string, ids: string[]) => (ids.length ? check(await db.from(table).select('*').eq('user_id', ownerId).in('id', ids)) || [] : []) as Row[]
  const [commerce, cod] = await Promise.all([
    load('commerce_orders', open.map(j => j.commerce_order_id).filter(Boolean)), load('crm_orders', open.map(j => j.cod_order_id).filter(Boolean)),
  ])
  const orders = new Map([...commerce, ...cod].map(o => [String(o.id), o]))
  let zones: ZoneLike[] | null = null
  const out: Row[] = []
  for (const job of jobs) {
    const order = cancelsWithOrder(job.status) ? orders.get(String(job.commerce_order_id || job.cod_order_id)) : null
    if (!order) { out.push(job); continue }
    if (order.status === 'cancelled' || (order.status === 'returned' && job.status !== 'failed')) {
      if (!(await cancelWithOrder(db, job))) out.push(job)
      continue
    }
    const copy = orderCopy(job.order_kind, order, [])
    const same = (k: string) => (k === 'cod_amount' ? num(job[k]) === num(copy[k]) : (job[k] ?? null) === (copy[k] ?? null))
    const changed: string[] = FOLLOWED.filter(k => !same(k))
    if (!changed.length) { out.push(job); continue }
    const moved = changed.some(k => ADDRESS.includes(k))
    const patch: Row = { ...Object.fromEntries(changed.map(k => [k, copy[k] ?? null])), updated_at: new Date().toISOString() }
    if (moved) patch.delivery_zone_id = orderCopy(job.order_kind, order, (zones ||= await loadZones(db, ownerId))).delivery_zone_id
    const now = check(await db.from('delivery_jobs').update(patch).eq('id', job.id).eq('user_id', ownerId).eq('status', job.status).select('*').maybeSingle()) as Row | null
    if (!now) { out.push(job); continue }
    out.push(now)
    const paid = changed.includes('cod_amount')
    if (!moved && !paid) continue
    await logEvent(db, now, 'order_changed', { actorKind: 'system', details: { address: moved, ...(paid ? { from: num(job.cod_amount), amount: num(now.cod_amount), currency: now.currency } : {}) } })
    if (opts.tell && courierShouldHear(now)) await tellCourier(db, now, 'changed')
  }
  return out
}

/** The order was cancelled: so is its delivery. False when the delivery changed in the meantime. */
async function cancelWithOrder(db: DB, job: Row): Promise<boolean> {
  const now = new Date().toISOString()
  const j = check(await db.from('delivery_jobs').update({ status: 'cancelled', cancelled_at: now, updated_at: now }).eq('id', job.id).eq('user_id', job.user_id).eq('status', job.status).select('*').maybeSingle()) as Row | null
  if (!j) return false
  await logEvent(db, j, 'status', { from: job.status, to: 'cancelled', actorKind: 'system', details: { reason: 'order_cancelled' } })
  if (courierShouldHear(job)) await tellCourier(db, j, 'cancelled')
  return true
}

/** The order of a stop on the route changed: bell for a courier with a team login, WhatsApp to their phone otherwise. */
async function tellCourier(db: DB, j: Row, what: 'cancelled' | 'changed') {
  try {
    const c = check(await db.from('delivery_couriers').select('id, name, phone, language, member_user_id, is_active').eq('id', j.courier_id).eq('user_id', j.user_id).maybeSingle()) as Row | null
    if (!c) return
    const number = String(j.order_ref || '')
    if (c.member_user_id) {
      if (what === 'cancelled') await insertCodedNotification({ userId: c.member_user_id, type: 'warning', code: 'delivery_cancelled', params: { number }, title: `Delivery #${number} cancelled`, body: 'The order was cancelled, so the stop was removed from your route.', link: '/dashboard/delivery' })
      else await insertCodedNotification({ userId: c.member_user_id, type: 'warning', code: 'delivery_changed', params: { number }, title: `Delivery #${number} changed`, body: 'The address or the amount to collect changed. Open the stop before you deliver it.', link: '/dashboard/delivery' })
      await logEvent(db, j, 'courier_notified', { actorKind: 'system', details: { via: 'bell', courier_id: c.id } })
      return
    }
    if (c.is_active && c.phone) {
      const settings = await getSettings(db, j.user_id)
      const lang = langOf(c.language)
      const customer = String(j.customer_name || '')
      const address = [j.address_text, j.city].filter(Boolean).join(', ') || navigationUrl(j) || '-'
      const amount = formatMoney(num(j.cod_amount), j.currency, lang)
      const r = await sendWhatsApp({
        userId: j.user_id, phone: c.phone, instanceId: settings.instance_id || j.instance_id, text: render(`courier_${what}`, lang, { number, customer, address, amount }),
        messageKind: what === 'cancelled' ? { kind: 'delivery_courier_cancelled', params: [c.name || '', `#${number}`, customer] } : { kind: 'delivery_courier_changed', params: [c.name || '', `#${number}`, address, amount] },
      })
      await logEvent(db, j, 'courier_notified', { actorKind: 'system', details: { via: 'whatsapp', courier_id: c.id, ok: r.ok, error: r.error || null } })
    }
  } catch (e) {
    console.error('[delivery] courier notice:', (e as Error)?.message)
  }
}

/** Failed delivery → bell notification for the owner + delivery team, push to the app. */
async function alertTeam(db: DB, j: Row) {
  try {
    const recipients = new Set<string>([j.user_id])
    const about = async (access: RecordAccess) => !!(await jobsInAccess(access, [j])).length
    const audience = await teamAudience(j.user_id, 'delivery', null, undefined, 'view', about).catch(() => null)
    audience?.allowed.forEach(id => recipients.add(id))
    const courier = await courierName(db, j.courier_id)
    const params = { number: j.order_ref || '', courier, reason: j.failure_reason || 'other' }
    for (const userId of recipients) {
      await insertCodedNotification({ userId, type: 'warning', code: 'delivery_failed', params, title: `Delivery #${params.number} failed`, body: `${courier}: ${params.reason}`, link: `/dashboard/delivery?job=${j.id}` })
    }
    await sendMobilePush(j.user_id, 'delivery_failed', params, { job_id: j.id }, { about })
  } catch (e) { console.error('[delivery] alert failed:', (e as Error)?.message) }
}

/** Cash collected on delivery → payment on the order. A delivered COD order is not asked to be confirmed any more, paid or not. */
async function recordCash(db: DB, j: Row, actor: Actor) {
  try { await cashToOrder(db, j, num(j.cash_collected), actor) } catch (e) { console.error('[delivery] cash record:', (e as Error)?.message) }
}

/** The order as paid with the cash of this delivery. A correction changes the payment of this delivery; `was` = the amount before it. */
async function cashToOrder(db: DB, j: Row, cash: number, actor: Actor, was = 0) {
  const actorId = actor.kind === 'staff' ? actor.id : null
  if (j.order_kind === 'commerce') {
    await correctPayment(j.user_id, { orderId: j.commerce_order_id, amount: cash, provider: 'cash', method: 'cash_on_delivery', providerRef: `delivery:${j.id}`, actorId, raw: { delivery_job_id: j.id } })
    return
  }
  let order = check(await db.from('crm_orders').select('*').eq('id', j.cod_order_id).eq('user_id', j.user_id).maybeSingle()) as Row | null
  if (!order) return
  const by = actor.kind === 'staff' ? { actorType: 'user' as const, actorId } : { actorType: 'store' as const }
  const full = (n: number) => n > 0 && n + 0.0005 >= num(j.cod_amount)
  if (order.payment_status === 'paid' && full(was) && !full(cash)) {
    order = (await applyOrderAction(db, order as never, 'mark_unpaid', { ...by, settings: { ...(await loadCodSettings(db, j.user_id)).cod, push_to_store: false } })) || order
  }
  await applyStoreNews(db, order as never, { shipped: true, paid: full(cash) }, by)
}

/** Staff: move to another courier / day / unassign. */
export async function reassign(db: DB, job: Row, p: { courierId: string | null; routeDate?: string | null }, actorId: string) {
  if (['delivered', 'cancelled'].includes(job.status)) throw new DeliveryError('final', 'This delivery is closed', 409)
  if (['picked_up', 'on_the_way'].includes(job.status) && p.courierId !== job.courier_id) {
    // Handing over mid-route is allowed; the job goes back to "assigned".
  }
  const now = new Date().toISOString()
  const patch: Row = { updated_at: now }
  // A failed delivery of an earlier day is tried again today.
  const date = p.routeDate || (job.status === 'failed' && p.courierId ? dayKey(Date.now(), (await getSettings(db, job.user_id)).timezone) : job.route_date)
  if (date !== job.route_date) patch.route_date = date
  if (p.courierId) {
    const c = check(await db.from('delivery_couriers').select('id').eq('id', p.courierId).eq('user_id', job.user_id).eq('is_active', true).maybeSingle())
    if (!c) throw new DeliveryError('courier_not_found', 'Courier not found or inactive', 404)
    Object.assign(patch, { courier_id: p.courierId, status: 'assigned', assigned_at: now, sequence: (await lastStop(db, p.courierId, date)) + 1, failure_reason: null, failure_note: null })
  } else {
    Object.assign(patch, { courier_id: null, status: 'unassigned', assigned_at: null })
  }
  if (job.status === 'failed') Object.assign(patch, NEW_TRY)
  const { data: r, error } = await db.from('delivery_jobs').update(patch).eq('id', job.id).eq('user_id', job.user_id).eq('status', job.status).select('*').maybeSingle()
  if (error) throw takenOr(error)
  if (!r) throw new DeliveryError('conflict', 'The delivery changed meanwhile, reload it', 409)
  if (job.status === 'failed') await keepOldProof(db, job)
  await logEvent(db, r, 'assign', { from: job.status, to: r.status, actorId, details: { courier_id: p.courierId, from_courier_id: job.courier_id || null, route_date: r.route_date } })
  if (p.courierId && p.courierId !== job.courier_id) await notifyCouriers(db, job.user_id, [r])
  return r
}

/** Stop order of a courier's day, stops carried over included: explicit ids, or nearest-neighbour from the store. */
export async function reorderRoute(db: DB, ownerId: string, courierId: string, date: string, ids: string[] | 'optimize') {
  const jobs = (check(await db.from('delivery_jobs').select('id, lat, lng, sequence, status').eq('user_id', ownerId).eq('courier_id', courierId).lte('route_date', date).in('status', ACTIVE_STATUSES).order('sequence')) || []) as Row[]
  let order: string[]
  if (ids === 'optimize') {
    let start: LatLng | null = null
    try { const s = await getCommerceSettings(ownerId, db); if (isLatLng(s.store_lat, s.store_lng)) start = { lat: s.store_lat!, lng: s.store_lng! } } catch { /* no store location */ }
    order = orderStops(jobs as { id: string; lat: number | null; lng: number | null }[], start).map(j => j.id)
  } else {
    const known = new Set(jobs.map(j => j.id))
    order = ids.filter(id => known.has(id))
    for (const j of jobs) if (!order.includes(j.id)) order.push(j.id)
  }
  await Promise.all(order.map((id, i) => db.from('delivery_jobs').update({ sequence: i + 1 }).eq('id', id).eq('user_id', ownerId)))
  return order
}

// ── Proof of delivery ─────────────────────────────────────────────────────────

const assertOpenForProof = (job: Row) => {
  if (!['assigned', 'picked_up', 'on_the_way'].includes(job.status)) throw new DeliveryError('final', 'This delivery is closed', 409)
}

export async function sendOtp(db: DB, job: Row, actor: Actor) {
  assertOpenForProof(job)
  if (!job.customer_phone) throw new DeliveryError('no_phone', 'The customer has no phone number', 409)
  if (job.otp_verified_at) throw new DeliveryError('otp_verified', 'The code was already confirmed', 409)
  if (job.otp_sent_at && Date.now() - Date.parse(job.otp_sent_at) < 60_000) throw new DeliveryError('otp_wait', 'Wait a minute before sending a new code', 429)
  const code = newOtp()
  const s = await getSettings(db, job.user_id)
  const lang = langOf(job.language)
  const r = await sendWhatsApp({ userId: job.user_id, phone: job.customer_phone, text: render('otp', lang, { number: job.order_ref || '', code }, s.messages), instanceId: s.instance_id || job.instance_id, contactId: job.contact_id, sentBy: actor.kind === 'staff' && actor.id ? actor.id : undefined,
    messageKind: { kind: 'delivery_code', params: [code] } })
  if (!r.ok) throw new DeliveryError('otp_send_failed', 'The code could not be sent on WhatsApp', 502, { reason: r.error || null })
  check(await db.from('delivery_jobs').update({ otp_hash: otpHash(job.id, code), otp_sent_at: new Date().toISOString(), otp_attempts: 0, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', job.user_id))
  await logEvent(db, job, 'otp_sent', { actorKind: actor.kind, actorId: actor.courierId || actor.id })
  return { sent: true }
}

export async function verifyOtp(db: DB, job: Row, code: string, actor: Actor) {
  assertOpenForProof(job)
  const result = checkOtp(job as { id: string }, code)
  if (result === 'wrong') {
    check(await db.from('delivery_jobs').update({ otp_attempts: (job.otp_attempts || 0) + 1 }).eq('id', job.id).eq('user_id', job.user_id))
    await logEvent(db, job, 'otp_failed', { actorKind: actor.kind, actorId: actor.courierId || actor.id })
    const left = Math.max(0, OTP_MAX_ATTEMPTS - (job.otp_attempts || 0) - 1)
    throw new DeliveryError('otp_wrong', 'Wrong code', 400, { attempts_left: left })
  }
  if (result !== 'ok') throw new DeliveryError(`otp_${result}`, result === 'locked' ? 'Too many wrong codes, send a new one' : result === 'expired' ? 'The code expired, send a new one' : 'Send the code first', 409)
  check(await db.from('delivery_jobs').update({ otp_verified_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', job.user_id))
  await logEvent(db, job, 'proof', { actorKind: actor.kind, actorId: actor.courierId || actor.id, details: { kind: 'otp' } })
  return { verified: true }
}

const MAX_PHOTO = 6 * 1024 * 1024

/** data:image/jpeg;base64,… (or raw base64 + mime) → private storage. */
export async function savePhoto(db: DB, job: Row, dataUrl: string, actor: Actor) {
  assertOpenForProof(job)
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''))
  if (!m) throw new DeliveryError('invalid_photo', 'Send a JPEG, PNG or WebP photo', 400)
  const buf = Buffer.from(m[2], 'base64')
  if (!buf.length || buf.length > MAX_PHOTO) throw new DeliveryError('invalid_photo', 'The photo must be under 6 MB', 400)
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8
  const isPng = buf[0] === 0x89 && buf[1] === 0x50
  const isWebp = buf.slice(8, 12).toString('ascii') === 'WEBP'
  if (!(isJpeg || isPng || isWebp)) throw new DeliveryError('invalid_photo', 'Send a JPEG, PNG or WebP photo', 400)
  const ext = isJpeg ? 'jpg' : isPng ? 'png' : 'webp'
  const path = `${job.user_id}/delivery/${job.id}-${Date.now()}.${ext}`
  const ok = await uploadCrmFile(path, buf, isJpeg ? 'image/jpeg' : isPng ? 'image/png' : 'image/webp')
  if (!ok) throw new DeliveryError('upload_failed', 'The photo could not be saved, try again', 502)
  check(await db.from('delivery_jobs').update({ photo_path: path, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', job.user_id))
  await logEvent(db, job, 'proof', { actorKind: actor.kind, actorId: actor.courierId || actor.id, details: { kind: 'photo' } })
  return { saved: true }
}

export async function saveSignature(db: DB, job: Row, strokes: unknown, actor: Actor) {
  assertOpenForProof(job)
  const svg = signatureSvg(strokes)
  if (!svg) throw new DeliveryError('invalid_signature', 'Ask the customer to sign in the box', 400)
  check(await db.from('delivery_jobs').update({ signature_svg: svg, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', job.user_id))
  await logEvent(db, job, 'proof', { actorKind: actor.kind, actorId: actor.courierId || actor.id, details: { kind: 'signature' } })
  return { saved: true }
}

/**
 * The cash of a stop. Corrected after the delivery, the order's payment follows;
 * cash that was already handed over is only corrected by a manager, with a note,
 * and changes what that handover should have been.
 */
export async function setCash(db: DB, job: Row, amount: unknown, actor: Actor, office: { manager?: boolean; note?: unknown } = {}) {
  const note = str(office.note, 500)
  if (job.settlement_id && !office.manager) throw new DeliveryError('settled', 'This cash was already handed over', 409)
  if (!['assigned', 'picked_up', 'on_the_way', 'delivered'].includes(job.status)) throw new DeliveryError('final', 'This delivery is closed', 409)
  if (job.status === 'delivered' && actor.kind === 'courier') throw new DeliveryError('final', 'Ask the office to correct the amount', 409)
  const n = round3(num(amount, NaN))
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new DeliveryError('invalid_amount', 'Enter the amount received', 400, { fields: ['cash_collected'] })
  const was = num(job.cash_collected)
  if (job.settlement_id && !note) throw new DeliveryError('cash_note_required', 'Write why the amount is corrected', 400, { fields: ['cash_note'] })
  let q = db.from('delivery_jobs').update({ cash_collected: n, updated_at: new Date().toISOString() }).eq('id', job.id).eq('user_id', job.user_id).eq('status', job.status)
  q = job.settlement_id ? q.eq('settlement_id', job.settlement_id) : q.is('settlement_id', null)
  q = job.cash_collected === null || job.cash_collected === undefined ? q.is('cash_collected', null) : q.eq('cash_collected', job.cash_collected)
  if (!check(await q.select('id').maybeSingle())) throw new DeliveryError('conflict', 'The delivery changed meanwhile, reload it', 409)
  if (job.status === 'delivered' && n !== was) {
    try { await cashToOrder(db, job, n, actor, was) } catch (e) {
      check(await db.from('delivery_jobs').update({ cash_collected: job.cash_collected ?? null }).eq('id', job.id).eq('user_id', job.user_id))
      if (e instanceof CommerceError) throw new DeliveryError(e.code, e.message, e.status)
      throw e
    }
    if (job.settlement_id) await correctSettlement(db, job, round3(n - was))
  }
  await logEvent(db, job, 'cash', { actorKind: actor.kind, actorId: actor.courierId || actor.id, details: {
    amount: n, expected: num(job.cod_amount), currency: job.currency, ...(job.status === 'delivered' && n !== was ? { corrected_from: was } : {}), ...(note ? { note } : {}),
  } })
  return { saved: true, cash_collected: n }
}

/** The handover this delivery is part of should have been `by` more. */
async function correctSettlement(db: DB, job: Row, by: number) {
  for (let i = 0; i < 5; i++) {
    const row = check(await db.from('delivery_settlements').select('id, expected, received').eq('id', job.settlement_id).eq('user_id', job.user_id).maybeSingle()) as Row | null
    if (!row) return
    const expected = round3(num(row.expected) + by)
    const done = check(await db.from('delivery_settlements').update({ expected, difference: settlementDifference(expected, num(row.received)) })
      .eq('id', row.id).eq('user_id', job.user_id).eq('expected', row.expected).select('id').maybeSingle())
    if (done) return
  }
}

export async function saveLocation(db: DB, courierId: string, lat: number, lng: number) {
  if (!isLatLng(lat, lng)) return
  await db.from('delivery_couriers').update({ last_lat: lat, last_lng: lng, last_seen_at: new Date().toISOString() }).eq('id', courierId)
}

// ── Courier route ─────────────────────────────────────────────────────────────

/** A courier's stops for `date` plus earlier stops still open (carried over). */
export async function courierRoute(db: DB, courier: Row, date: string) {
  const [today, carried] = await Promise.all([
    db.from('delivery_jobs').select('*').eq('courier_id', courier.id).eq('user_id', courier.user_id).eq('route_date', date).neq('status', 'cancelled').order('sequence'),
    db.from('delivery_jobs').select('*').eq('courier_id', courier.id).eq('user_id', courier.user_id).lt('route_date', date).in('status', ACTIVE_STATUSES).order('route_date').order('sequence').limit(50),
  ])
  const jobs = (await followOrders(db, [...((check(carried) || []) as Row[]), ...((check(today) || []) as Row[])])).sort((a, b) => a.sequence - b.sequence)
  const s = await getSettings(db, courier.user_id)
  const store = await storeName(db, courier.user_id)
  return {
    courier: { id: courier.id, name: courier.name, phone: courier.phone, language: courier.language },
    store, date, timezone: s.timezone,
    proof: { require_photo: s.require_photo, require_signature: s.require_signature, require_otp: s.require_otp },
    jobs: jobs.map(j => jobOut(j, { carried: j.route_date < date })),
    cash: { ...cashSummary(jobs as CashJob[]), currencies: cashByCurrency(jobs as CashJob[]) },
  }
}

/** Courier action on one of their jobs (secret link or app). */
export async function courierAction(db: DB, courier: Row, jobId: string, b: Row) {
  if (!isUuid(jobId)) throw new DeliveryError('not_found', 'Delivery not found', 404)
  let job = check(await db.from('delivery_jobs').select('*').eq('id', jobId).eq('user_id', courier.user_id).eq('courier_id', courier.id).maybeSingle()) as Row | null
  if (job && b.action === 'status') {
    job = (await followOrders(db, [job]))[0]
    if (!job) throw new DeliveryError('conflict', 'The order was cancelled', 409)
  }
  if (!job) throw new DeliveryError('not_found', 'Delivery not found', 404)
  const actor: Actor = { kind: 'courier', id: courier.member_user_id || null, courierId: courier.id }
  const lat = typeof b.lat === 'number' ? b.lat : null
  const lng = typeof b.lng === 'number' ? b.lng : null
  switch (b.action) {
    case 'status': {
      const to = String(b.status) as JobStatus
      if (to === 'delivered' && b.cash_collected !== undefined && b.cash_collected !== null && b.cash_collected !== '') {
        await setCash(db, job, b.cash_collected, actor)
        job.cash_collected = round3(num(b.cash_collected))
      }
      const updated = await changeStatus(db, job, { to, reason: b.reason || null, note: b.note || null, lat, lng }, actor)
      return jobOut(updated)
    }
    case 'otp_send': await sendOtp(db, job, actor); break
    case 'otp_verify': await verifyOtp(db, job, String(b.code || ''), actor); break
    case 'photo': await savePhoto(db, job, String(b.photo || ''), actor); break
    case 'signature': await saveSignature(db, job, b.strokes, actor); break
    case 'cash': await setCash(db, job, b.amount, actor); break
    default: throw new DeliveryError('invalid_action', 'Unknown action', 400)
  }
  return jobOut(check(await db.from('delivery_jobs').select('*').eq('id', job.id).maybeSingle()) as Row)
}

// ── Reconciliation ────────────────────────────────────────────────────────────

/** Per-courier cash for a day (delivered that day) and unsettled totals. */
export async function reconciliation(db: DB, ownerId: string, date: string, access: RecordAccess) {
  const [couriers, jobs, unsettled, settlements] = await Promise.all([
    db.from('delivery_couriers').select('*').eq('user_id', ownerId).order('name'),
    db.from('delivery_jobs').select('id, courier_id, status, cod_amount, cash_collected, settlement_id, currency, order_ref, customer_name, delivered_at, failure_reason, commerce_order_id, cod_order_id').eq('user_id', ownerId).eq('route_date', date).neq('status', 'cancelled'),
    db.from('delivery_jobs').select('id, courier_id, cash_collected, currency, route_date, commerce_order_id, cod_order_id').eq('user_id', ownerId).eq('status', 'delivered').is('settlement_id', null).lte('route_date', date).gt('cash_collected', 0),
    db.from('delivery_settlements').select('*').eq('user_id', ownerId).eq('route_date', date).order('created_at', { ascending: false }),
  ])
  const all = await jobsInAccess(access, (check(jobs) || []) as Row[])
  const open = await jobsInAccess(access, (check(unsettled) || []) as Row[])
  const rows = ((check(couriers) || []) as Row[]).map(c => {
    const mine = all.filter(j => j.courier_id === c.id)
    const pend = open.filter(j => j.courier_id === c.id)
    const days = cashByCurrency(mine as CashJob[])
    const currencies = [...new Set([...days.map(d => String(d.currency)), ...pend.map(j => String(j.currency || 'USD'))])]
    return {
      courier: courierOut(c), summary: cashSummary(mine as CashJob[]),
      // Two currencies are two amounts: shown and handed over each on its own.
      cash: currencies.map(currency => {
        const day = days.find(d => d.currency === currency)
        const waiting = pend.filter(j => String(j.currency || 'USD') === currency)
        return {
          currency, due: day?.due || 0, collected: day?.collected || 0, short: day?.short || 0,
          to_settle: round3(waiting.reduce((s, j) => s + num(j.cash_collected), 0)), to_settle_jobs: waiting.length,
          oldest_unsettled: waiting.reduce<string | null>((m, j) => (!m || j.route_date < m ? j.route_date : m), null),
        }
      }),
      jobs: mine.map(j => ({ id: j.id, status: j.status, order_ref: j.order_ref, customer_name: j.customer_name, cod_amount: num(j.cod_amount), cash_collected: j.cash_collected === null ? null : num(j.cash_collected), settled: !!j.settlement_id, failure_reason: j.failure_reason, currency: j.currency })),
    }
  }).filter(r => r.summary.jobs > 0 || r.cash.some(m => m.to_settle > 0) || r.courier.is_active)
  return { date, couriers: rows, settlements: check(settlements) || [] }
}

/** Courier hands over the cash of one currency: all delivered, unsettled jobs up to `date`. */
export async function settle(ctx: Ctx, courierId: string, date: string, received: unknown, note?: string | null, currency?: string | null) {
  const { db, ownerId } = ctx
  const c = check(await db.from('delivery_couriers').select('id').eq('id', courierId).eq('user_id', ownerId).maybeSingle())
  if (!c) throw new DeliveryError('not_found', 'Courier not found', 404)
  const open = (check(await db.from('delivery_jobs').select('id, cash_collected, currency').eq('user_id', ownerId).eq('courier_id', courierId).eq('status', 'delivered').is('settlement_id', null).lte('route_date', date).gt('cash_collected', 0)) || []) as Row[]
  const inCurrency = (j: Row) => String(j.currency || 'USD')
  const jobs = currency ? open.filter(j => inCurrency(j) === currency) : open
  if (!jobs.length) throw new DeliveryError('nothing_to_settle', 'There is no cash to settle for this courier', 409)
  if (new Set(jobs.map(inCurrency)).size > 1) throw new DeliveryError('currency_required', 'Choose the currency of this handover', 400, { fields: ['currency'] })
  const got = round3(num(received, NaN))
  if (!Number.isFinite(got) || got < 0) throw new DeliveryError('invalid_amount', 'Enter the amount received', 400, { fields: ['received'] })
  const expected = round3(jobs.reduce((s, j) => s + num(j.cash_collected), 0))
  const row = check(await db.from('delivery_settlements').insert({
    user_id: ownerId, courier_id: courierId, route_date: date, currency: jobs[0].currency || 'USD', expected, received: got,
    difference: settlementDifference(expected, got), jobs_count: jobs.length, note: str(note, 500) || null, settled_by: ctx.actorId,
  }).select('*').single()) as Row
  const mine = (check(await db.from('delivery_jobs').update({ settlement_id: row.id }).in('id', jobs.map(j => j.id)).eq('user_id', ownerId).is('settlement_id', null).select('id')) || []) as Row[]
  if (!mine.length) {
    // Somebody else recorded the same handover a moment ago.
    check(await db.from('delivery_settlements').delete().eq('id', row.id).eq('user_id', ownerId))
    throw new DeliveryError('nothing_to_settle', 'There is no cash to settle for this courier', 409)
  }
  return row
}

// ── Dashboard board ───────────────────────────────────────────────────────────

/** Failed deliveries of earlier days whose order still waits: nobody planned them again. */
async function earlierFailed(db: DB, ownerId: string, date: string): Promise<Row[]> {
  const failed = (check(await db.from('delivery_jobs').select('*').eq('user_id', ownerId).eq('status', 'failed').lt('route_date', date).order('route_date', { ascending: false }).limit(200)) || []) as Row[]
  const out: Row[] = []
  for (const kind of ['commerce', 'cod'] as const) {
    const id = (j: Row) => String(j.commerce_order_id || j.cod_order_id)
    const mine = failed.filter(j => j.order_kind === kind)
    if (!mine.length) continue
    const ids = [...new Set(mine.map(id))]
    const [planned, waiting] = await Promise.all([
      openJobOrderIds(db, ownerId, kind, ids),
      db.from(kind === 'commerce' ? 'commerce_orders' : 'crm_orders').select('id').eq('user_id', ownerId).in('id', ids).in('status', kind === 'commerce' ? COMMERCE_READY : COD_READY),
    ])
    const open = new Set(((check(waiting) || []) as Row[]).map(o => String(o.id)))
    const seen = new Set<string>()
    for (const j of mine) if (open.has(id(j)) && !planned.has(id(j)) && !seen.has(id(j))) { seen.add(id(j)); out.push(j) }
  }
  return out
}

export async function board(db: DB, ownerId: string, date: string, access: RecordAccess) {
  const [jobs, couriers, failed] = await Promise.all([
    db.from('delivery_jobs').select('*').eq('user_id', ownerId).or(`route_date.eq.${date},and(route_date.lt.${date},status.in.(unassigned,assigned,picked_up,on_the_way))`).order('sequence').limit(1000),
    db.from('delivery_couriers').select('*').eq('user_id', ownerId).order('name'),
    earlierFailed(db, ownerId, date),
  ])
  const list = (await jobsInAccess(access, [...(check(jobs) || []) as Row[], ...failed])).map(j => jobOut(j, { carried: j.route_date < date }))
  const cs = ((check(couriers) || []) as Row[]).map(courierOut)
  // Failed deliveries of earlier days are listed to be planned again, not counted in this day.
  const day = list.filter(j => j.status !== 'failed' || j.route_date === date)
  const count = (st: string) => day.filter(j => j.status === st).length
  return {
    date, jobs: list, couriers: cs,
    stats: {
      total: day.filter(j => j.status !== 'cancelled').length, unassigned: count('unassigned'), assigned: count('assigned'),
      out: count('picked_up') + count('on_the_way'), delivered: count('delivered'), failed: count('failed'),
      cash: { ...cashSummary(day), currencies: cashByCurrency(day) },
    },
  }
}

// ── Public tracking ───────────────────────────────────────────────────────────

/** Customer tracking page data: status, live ETA, courier first name, positions. */
export async function trackingView(db: DB, token: string) {
  const j = check(await db.from('delivery_jobs').select('*').eq('track_token', token).maybeSingle()) as Row | null
  if (!j) return null
  const s = await getSettings(db, j.user_id)
  let courier: Row | null = null
  if (j.courier_id) courier = check(await db.from('delivery_couriers').select('name, last_lat, last_lng, last_seen_at').eq('id', j.courier_id).maybeSingle()) as Row | null
  const live = j.status === 'on_the_way' && courier && isLatLng(courier.last_lat, courier.last_lng) && courier.last_seen_at && Date.now() - Date.parse(courier.last_seen_at) < 15 * 60_000
  let eta = j.eta_at as string | null
  if (live && isLatLng(j.lat, j.lng)) {
    const before = ((check(await db.from('delivery_jobs').select('id').eq('courier_id', j.courier_id).eq('route_date', j.route_date).eq('status', 'on_the_way').neq('id', j.id).lt('sequence', j.sequence)) || []) as Row[]).length
    eta = new Date(Date.now() + etaMinutes({ from: { lat: courier!.last_lat, lng: courier!.last_lng }, to: { lat: j.lat, lng: j.lng }, stopsBefore: before, perStop: s.minutes_per_stop, speedKmh: s.avg_speed_kmh }) * 60_000).toISOString()
  }
  let business: Row = { name: '', logo_url: null, brand_color: null }
  try {
    const cs = await getCommerceSettings(j.user_id, db)
    business.name = cs.store_name || ''
  } catch { /* defaults */ }
  if (!business.name) {
    const { data } = await db.from('appointment_settings').select('business_name, logo_url, brand_color').eq('user_id', j.user_id).maybeSingle()
    if (data) business = { name: (data as Row).business_name || '', logo_url: (data as Row).logo_url || null, brand_color: (data as Row).brand_color || null }
  }
  const closed = ['delivered', 'failed', 'cancelled'].includes(j.status)
  return {
    language: langOf(j.language), status: j.status as JobStatus, order_ref: j.order_ref, customer_name: j.customer_name ? String(j.customer_name).split(/\s+/)[0] : null,
    courier_name: courier?.name ? String(courier.name).split(/\s+/)[0] : null,
    eta_at: closed ? null : eta, timezone: s.timezone,
    destination: !closed && isLatLng(j.lat, j.lng) ? { lat: j.lat, lng: j.lng } : null,
    courier_position: !closed && live ? { lat: courier!.last_lat, lng: courier!.last_lng, at: courier!.last_seen_at } : null,
    times: { assigned: j.assigned_at, picked_up: j.picked_up_at, on_the_way: j.on_the_way_at, delivered: j.delivered_at, failed: j.failed_at },
    business,
  }
}

// ── Member courier (mobile app / dashboard) ───────────────────────────────────

/** Signed-in courier (team member or owner) + plan check. Writes the error response. */
export async function requireCourierUser(req: NextApiRequest, res: NextApiResponse): Promise<{ db: DB; courier: Row } | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  try {
    const access = await planAccess(user.userId)
    if (!access.delivery) { res.status(403).json(PLAN_ERROR); return null }
    const db = supabaseAdmin()
    const courier = await courierForUser(db, user)
    if (!courier) { res.status(404).json({ error: 'You are not a courier in this account', code: 'not_courier' }); return null }
    return { db, courier }
  } catch (e) { sendError(res, e); return null }
}
