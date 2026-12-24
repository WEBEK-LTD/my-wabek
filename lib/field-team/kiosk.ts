// Shop tablet / kiosk mode (roadmap #117) — server side.
//
// A tablet is paired once with a 6-digit code shown in the dashboard; it then
// holds a random device token (only its sha256 is stored). Every customer
// action is a "submission" with a client id made on the tablet, so a
// submission replayed from the tablet's offline queue is applied once.
// The modes reuse existing areas: queue tickets (lib/appointments/queue),
// loyalty accounts (lib/growth/loyalty), CSAT answers (helpdesk_surveys of
// lib/crm-support) and the product catalog (lib/commerce).
import type { NextApiRequest } from 'next'
import { createHash, randomBytes, randomInt } from 'crypto'
import { getUserPlan } from '@/lib/middleware'
import { takeTicket, todaysTickets, type LineRow } from '@/lib/appointments/queue'
import { loadSettings as loadSchedulingSettings, findOrCreateContact } from '@/lib/appointments/server'
import { dateKeyIn, queueStats, ticketLabel } from '@/lib/appointments/core'
import { getOrCreateAccount, applyPoints } from '@/lib/growth/loyalty'
import { pickInstance, sendImage, sendText } from '@/lib/commerce/messaging'
import { formatMoney } from '@/lib/commerce/money'
import { insertCodedNotification } from '@/lib/notification-codes'
import { productCaption } from '@/lib/commerce/cards'
import { normLang } from '@/lib/commerce/status'
import type { ProductRow } from '@/lib/commerce/catalog'
import type { KindMessage } from '@/lib/wa-message-kinds'
import { fieldWaText } from '@/locales/dashboard/field-team/whatsapp'
import { recordConsent } from './adapters'
import {
  CLAIM_TIMEOUT_MS, KIOSK_DEFAULTS, OFFLINE_NO_MESSAGE_AFTER_MS, PAIR_CODE_TTL_MIN, isClientId, isKioskMode, kioskPhone, pairCode, sanitizeKioskSettings,
  type KioskMode, type KioskSettings,
} from './core/kiosk'
import { totalPastEnd } from '@/lib/contacts-query'
import { HttpError, accountBrand, badRequest, check, fieldAccess, str, type DB } from './server'

export interface DeviceRow {
  id: string; user_id: string; name: string; branch_id: string | null; branch_label: string | null; modes: KioskMode[]
  queue_line_id: string | null; instance_id: string | null; settings: Record<string, unknown>; exit_pin_hash: string | null
  pair_code: string | null; pair_expires_at: string | null; token_hash: string | null; paired_at: string | null; last_seen_at: string | null
  app_version: string | null; is_active: boolean; created_at: string; updated_at: string
}

export const DEVICE_COLUMNS = 'id, user_id, name, branch_id, branch_label, modes, queue_line_id, instance_id, settings, exit_pin_hash, pair_code, pair_expires_at, token_hash, paired_at, last_seen_at, app_version, is_active, created_at, updated_at'

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
/** PIN digest the tablet can check offline (salted with the device id). */
export const pinDigest = (deviceId: string, pin: string) => sha256(`wabek-kiosk-pin:${deviceId}:${pin}`)

/** Dashboard view of a device (never the token hash or the PIN digest). */
export function publicDevice(d: DeviceRow, now = Date.now()) {
  const codeLive = !!d.pair_code && !!d.pair_expires_at && Date.parse(d.pair_expires_at) > now
  return {
    id: d.id, name: d.name, branch_id: d.branch_id, branch_label: d.branch_label, modes: d.modes, queue_line_id: d.queue_line_id,
    instance_id: d.instance_id, settings: sanitizeKioskSettings(d.settings), has_exit_pin: !!d.exit_pin_hash,
    pair_code: codeLive ? d.pair_code : null, pair_expires_at: codeLive ? d.pair_expires_at : null,
    paired: !!d.token_hash, paired_at: d.paired_at, last_seen_at: d.last_seen_at, online: !!d.last_seen_at && now - Date.parse(d.last_seen_at) < 3 * 60_000,
    app_version: d.app_version, is_active: d.is_active, created_at: d.created_at,
  }
}

/** A fresh pairing code (unique among live codes). */
export async function newPairCode(db: DB): Promise<{ code: string; expires: string }> {
  for (let i = 0; i < 8; i++) {
    const code = pairCode(() => randomInt(0, 1_000_000) / 1_000_000)
    const { data } = await db.from('kiosk_devices').select('id, pair_expires_at').eq('pair_code', code).maybeSingle()
    const row = data as { pair_expires_at?: string | null } | null
    if (!row || !row.pair_expires_at || Date.parse(row.pair_expires_at) < Date.now()) {
      if (row) await db.from('kiosk_devices').update({ pair_code: null, pair_expires_at: null }).eq('pair_code', code)
      return { code, expires: new Date(Date.now() + PAIR_CODE_TTL_MIN * 60_000).toISOString() }
    }
  }
  throw new Error('could not allocate a pairing code')
}

/** Tablet → token. The code is single-use; the previous token (if any) stops working. */
export async function pairDevice(db: DB, code: string, appVersion: string | null): Promise<{ token: string; device: DeviceRow }> {
  const c = code.replace(/\s/g, '')
  const { data } = await db.from('kiosk_devices').select(DEVICE_COLUMNS).eq('pair_code', c).maybeSingle()
  const d = data as DeviceRow | null
  if (!d || !d.pair_expires_at || Date.parse(d.pair_expires_at) < Date.now() || !d.is_active) throw new HttpError(404, 'invalid_code', 'This code is not valid or has expired. Create a new one in the dashboard.')
  const token = `kio_${randomBytes(32).toString('base64url')}`
  const now = new Date().toISOString()
  const upd = check(await db.from('kiosk_devices').update({
    token_hash: sha256(token), paired_at: now, last_seen_at: now, pair_code: null, pair_expires_at: null, app_version: appVersion, updated_at: now,
  }).eq('id', d.id).eq('pair_code', c).select(DEVICE_COLUMNS).maybeSingle())
  if (!upd) throw new HttpError(409, 'invalid_code', 'This code was just used. Create a new one in the dashboard.')
  return { token, device: upd as DeviceRow }
}

/** Device of a request's "Authorization: Kiosk <token>" header (null = not paired / revoked). */
export async function deviceFromRequest(db: DB, req: NextApiRequest): Promise<DeviceRow | null> {
  const h = String(req.headers.authorization || '')
  const m = /^Kiosk\s+(kio_[A-Za-z0-9_-]{20,80})$/.exec(h)
  if (!m) return null
  const { data } = await db.from('kiosk_devices').select(DEVICE_COLUMNS).eq('token_hash', sha256(m[1])).maybeSingle()
  const d = data as DeviceRow | null
  return d && d.is_active ? d : null
}

export interface KioskProduct { id: string; name: string; description: string | null; category: string | null; image_url: string | null; price: number; currency: string; compare_at_price: number | null; in_stock: boolean }

export interface KioskConfig {
  device: { id: string; name: string; branch: string | null; modes: KioskMode[]; exit_pin_digest: string | null }
  settings: KioskSettings
  business: { name: string; logo_url: string | null; language: string; country_code: string | null }
  consent_text: string
  queue: { id: string; name: string; is_open: boolean; waiting: number; est_wait_min: number } | null
  /** The first ones; the tablet loads the others from /api/kiosk/products. */
  products: KioskProduct[]
  products_total: number
  categories: string[]
  feedback_enabled: boolean
  generated_at: string
}

/** Active products of the tablet's catalog (or its one category), by name. */
export async function kioskProducts(db: DB, d: DeviceRow, p: { category?: string | null; from?: number; limit?: number }): Promise<{ products: KioskProduct[]; total: number }> {
  const only = sanitizeKioskSettings(d.settings).catalog_category || p.category
  const from = Math.max(0, p.from || 0)
  let q = db.from('commerce_products').select('id, name, description, category, image_url, price, currency, compare_at_price, track_inventory, stock_qty, is_active', { count: 'exact' })
    .eq('user_id', d.user_id).eq('is_active', true)
  if (only) q = q.eq('category', only)
  const { data, error, count } = await q.order('name').order('id').range(from, from + (p.limit || 60) - 1)
  const past = totalPastEnd(error)
  if (error && past === null) check({ data, error })
  return {
    total: past ?? (count || 0),
    products: ((data || []) as (ProductRow & { compare_at_price: number | null })[]).map(r => ({
      id: r.id, name: r.name, description: r.description ? r.description.slice(0, 400) : null, category: r.category || null, image_url: r.image_url || null,
      price: Number(r.price) || 0, currency: r.currency, compare_at_price: r.compare_at_price ? Number(r.compare_at_price) : null,
      in_stock: !r.track_inventory || r.stock_qty > 0,
    })),
  }
}

/** Every category that has an active product. */
export async function productCategories(db: DB, ownerId: string): Promise<string[]> {
  return ((check(await db.rpc('product_categories', { p_user: ownerId })) || []) as { category: string }[]).map(c => c.category)
}

/** Everything the tablet needs (cached on the tablet for offline use). */
export async function kioskConfig(db: DB, d: DeviceRow): Promise<KioskConfig> {
  const settings = sanitizeKioskSettings(d.settings, KIOSK_DEFAULTS)
  const [brand, access] = await Promise.all([accountBrand(db, d.user_id), fieldAccess(d.user_id)])
  const business = brand.name
  const lang = settings.language !== 'auto' ? settings.language : brand.language
  const modes = access.features.kiosk ? d.modes : []
  let queue: KioskConfig['queue'] = null
  if (modes.includes('checkin') && d.queue_line_id) {
    const { data: line } = await db.from('queue_lines').select('*').eq('id', d.queue_line_id).eq('user_id', d.user_id).maybeSingle()
    if (line) {
      const st = await loadSchedulingSettings(db, d.user_id).catch(() => null)
      const tickets = await todaysTickets(db, line as LineRow, st?.timezone || 'UTC').catch(() => [])
      const waiting = tickets.filter(t => t.status === 'waiting').length
      queue = { id: line.id, name: line.name, is_open: !!line.is_open, waiting, est_wait_min: waiting * Math.max(1, Number(line.avg_service_min) || 1) }
    }
  }
  let products: KioskProduct[] = []
  let products_total = 0
  let categories: string[] = []
  if (modes.includes('catalog')) {
    const [first, all] = await Promise.all([kioskProducts(db, d, { limit: 300 }), settings.catalog_category ? [settings.catalog_category] : productCategories(db, d.user_id)])
    products = first.products
    products_total = first.total
    categories = all
  }
  return {
    device: { id: d.id, name: d.name, branch: d.branch_label, modes, exit_pin_digest: d.exit_pin_hash },
    settings, business: { name: business, logo_url: settings.logo_url || brand.logo_url, language: lang, country_code: settings.country_code },
    consent_text: settings.consent_text || fieldWaText(lang, 'kiosk_consent_default', { business: business || '—' }),
    queue, products, products_total, categories,
    feedback_enabled: modes.includes('feedback'),
    generated_at: new Date().toISOString(),
  }
}

export interface SubmitInput { client_id: unknown; mode: unknown; created_at?: unknown; payload?: unknown }
export interface SubmitResult { ok: true; duplicate?: boolean; result: Record<string, unknown> }

/** The owner hears once in 30 days that the tablet's messages do not arrive (each one is in the tablet's activity). */
async function tellMessageFailed(db: DB, d: DeviceRow) {
  const { data } = await db.from('notifications').select('id').eq('user_id', d.user_id).eq('code', 'kiosk_message_failed').gte('created_at', new Date(Date.now() - 30 * 86400_000).toISOString()).limit(1)
  if (data?.length) return
  await insertCodedNotification({
    userId: d.user_id, type: 'warning', code: 'kiosk_message_failed', params: { name: d.name }, link: '/dashboard/field/kiosks',
    title: `Tablet “${d.name}” could not send a WhatsApp message`, body: 'Open the tablet’s activity to see why.',
  })
}

/** Link that opens a chat with the shop, for the customer to write first. */
async function chatLink(d: DeviceRow, text: string): Promise<string | null> {
  const inst = await pickInstance(d.user_id, d.instance_id) as { phone_number?: string | null } | null
  const phone = String(inst?.phone_number || '').replace(/\D/g, '')
  return phone.length >= 8 ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : null
}

const LOCK_RESULT = { pending: true }

/**
 * Apply one customer submission. Idempotent per (device, client_id): the row
 * is claimed first, a replay returns the stored result.
 */
export async function submitKiosk(db: DB, d: DeviceRow, input: SubmitInput, now = new Date()): Promise<SubmitResult> {
  if (!isClientId(input.client_id)) throw badRequest('invalid_client_id', 'client_id is required')
  if (!isKioskMode(input.mode)) throw badRequest('invalid_mode', 'Unknown mode')
  const access = await fieldAccess(d.user_id)
  if (!access.features.kiosk || !d.modes.includes(input.mode)) throw new HttpError(403, 'mode_disabled', 'This mode is turned off for this tablet')
  const p = (input.payload && typeof input.payload === 'object' ? input.payload : {}) as Record<string, unknown>
  const createdAt = typeof input.created_at === 'string' && !Number.isNaN(Date.parse(input.created_at)) ? new Date(input.created_at) : now
  const stale = now.getTime() - createdAt.getTime() > OFFLINE_NO_MESSAGE_AFTER_MS

  const brand = await accountBrand(db, d.user_id)
  const settings = sanitizeKioskSettings(d.settings)
  const lang = settings.language !== 'auto' ? settings.language : brand.language
  const business = brand.name
  const cc = settings.country_code

  const name = str(p.name, 120)
  const phoneRaw = p.phone
  const phone = phoneRaw ? kioskPhone(phoneRaw, cc) : null
  if (phoneRaw && !phone) throw badRequest('invalid_phone', 'Enter the WhatsApp number with the country code', 'phone')
  const consent = p.consent === true
  const consentText = consent ? (settings.consent_text || fieldWaText(lang, 'kiosk_consent_default', { business: business || '—' })) : null

  // Validate per mode before claiming the client id.
  if (input.mode === 'loyalty' && (!phone || !consent)) throw badRequest('consent_required', 'A WhatsApp number and consent are needed to join', !phone ? 'phone' : 'consent')
  if (input.mode === 'catalog' && (!phone || !consent)) throw badRequest('consent_required', 'A WhatsApp number and consent are needed', !phone ? 'phone' : 'consent')
  const score = Number(p.score)
  if (input.mode === 'feedback' && !(Number.isInteger(score) && score >= 1 && score <= 5)) throw badRequest('invalid_score', 'Choose a score from 1 to 5', 'score')
  let product: ProductRow | null = null
  if (input.mode === 'catalog') {
    const { data } = await db.from('commerce_products').select('*').eq('id', String(p.product_id || '')).eq('user_id', d.user_id).eq('is_active', true).maybeSingle()
    product = data as ProductRow | null
    if (!product) throw badRequest('invalid_product', 'This product is no longer available', 'product_id')
  }

  // Claim (device, client_id).
  let subId = ''
  const claim = await db.from('kiosk_submissions').insert({
    user_id: d.user_id, device_id: d.id, client_id: input.client_id, mode: input.mode, phone, name, consent, consent_text: consentText,
    score: input.mode === 'feedback' ? score : null, comment: input.mode === 'feedback' ? str(p.comment, 1000) : null,
    product_id: product?.id || null, result: LOCK_RESULT, client_created_at: createdAt.toISOString(),
  }).select('id').single()
  if (claim.error) {
    if ((claim.error as { code?: string }).code === '23505') {
      const prev = check(await db.from('kiosk_submissions').select('id, result, created_at').eq('device_id', d.id).eq('client_id', input.client_id).maybeSingle()) as { id: string; result: Record<string, unknown> | null; created_at: string } | null
      if (!prev?.result?.pending) return { ok: true, duplicate: true, result: prev?.result || {} }
      // Still being applied: the tablet asks again. One that stopped halfway is applied once more, never a third time.
      if (now.getTime() - Date.parse(prev.created_at) < CLAIM_TIMEOUT_MS) return { ok: true, duplicate: true, result: { pending: true } }
      if (prev.result.again) return { ok: true, duplicate: true, result: { interrupted: true } }
      const taken = check(await db.from('kiosk_submissions').update({ created_at: now.toISOString(), result: { ...LOCK_RESULT, again: true } })
        .eq('id', prev.id).eq('created_at', prev.created_at).select('id')) as { id: string }[]
      if (!taken.length) return { ok: true, duplicate: true, result: { pending: true } }
      subId = prev.id
    } else check(claim as { data: unknown; error: unknown })
  } else subId = (claim.data as { id: string }).id

  try {
    const result: Record<string, unknown> = {}
    const patch: Record<string, unknown> = {}
    let contactId: string | null = null
    if (phone && (consent || input.mode === 'checkin')) {
      contactId = await findOrCreateContact(db, d.user_id, phone, name, null, { source: 'form', source_detail: { form: 'tablet' } })
      patch.contact_id = contactId
    }
    if (consent && phone) await recordConsent(db, { ownerId: d.user_id, contactId, phone, channel: 'whatsapp', source: 'kiosk', text: consentText || '', at: createdAt.toISOString() })

    if (input.mode === 'checkin') {
      if (d.queue_line_id && !stale) {
        const { data: line } = await db.from('queue_lines').select('*').eq('id', d.queue_line_id).eq('user_id', d.user_id).maybeSingle()
        if (line && (line as LineRow).is_open) {
          const ticket = await takeTicket(db, line as LineRow, { name, phone, notify: !!phone, instanceId: d.instance_id })
          const st = await loadSchedulingSettings(db, d.user_id)
          const tickets = await todaysTickets(db, line as LineRow, st.timezone)
          const qs = queueStats(tickets, ticket.id, (line as LineRow).avg_service_min)
          patch.queue_ticket_id = ticket.id
          Object.assign(result, { ticket: ticketLabel((line as LineRow).prefix, ticket.number), ahead: qs.ahead, wait_min: qs.waitMin, ...(phone ? { message_sent: !!ticket.message_sent_at } : {}) })
        } else {
          result.queue_closed = true
        }
      }
      if (phone) {
        const st = await loadSchedulingSettings(db, d.user_id).catch(() => null)
        const tz = st?.timezone || 'UTC'
        const day = dateKeyIn(Date.now(), tz)
        const from = new Date(Date.now() - 12 * 3600_000).toISOString()
        const to = new Date(Date.now() + 14 * 3600_000).toISOString()
        const { data: appts } = await db.from('appointments').select('id, starts_at, status, service:appointment_services(name)')
          .eq('user_id', d.user_id).in('customer_phone', [phone, `+${phone}`]).gte('starts_at', from).lte('starts_at', to)
          .in('status', ['confirmed', 'pending', 'pending_payment']).order('starts_at').limit(5)
        const today = (appts || []).find(a => dateKeyIn(Date.parse((a as { starts_at: string }).starts_at), tz) === day) as { id: string; starts_at: string; service?: { name?: string } | { name?: string }[] | null } | undefined
        if (today) {
          const svc = Array.isArray(today.service) ? today.service[0] : today.service
          result.appointment = { id: today.id, starts_at: today.starts_at, service: svc?.name || null }
        }
      }
    }

    if (input.mode === 'loyalty' && phone) {
      const account = await getOrCreateAccount(d.user_id, phone, { name, contactId })
      const isNew = account.lifetime_points === 0 && account.orders_count === 0 && Date.now() - Date.parse((account as unknown as { created_at?: string }).created_at || new Date().toISOString()) < 60_000
      let balance = account.points_balance
      let added = 0
      if (isNew && settings.signup_points > 0) {
        const r = await applyPoints({ account, points: settings.signup_points, kind: 'signup', note: `kiosk:${d.id}` })
        if (r.ok) { balance = r.balance; added = settings.signup_points }
      }
      Object.assign(result, { new_member: isNew, points_balance: balance, points_added: added })
      // The welcome is for new members; someone who joined before only sees the balance.
      if (isNew && !stale) {
        const text = fieldWaText(lang, added ? 'loyalty_welcome_points' : 'loyalty_welcome', { business: business || '—', name: name || '', points: added })
        const s = await sendText({ userId: d.user_id, phone, text, instanceId: d.instance_id, contactId, messageKind: { kind: 'kiosk_welcome', params: [name || '', business || '—'] } })
        result.message_sent = s.ok
        if (!s.ok) { result.message_error = s.error; await tellMessageFailed(db, d) }
      }
    }

    if (input.mode === 'feedback') {
      const plan = await getUserPlan(d.user_id)
      if (!plan || plan.allow_csat === true) {
        const nowIso = now.toISOString()
        const { data: sv, error: svErr } = await db.from('helpdesk_surveys').insert({
          user_id: d.user_id, kind: 'csat', trigger: 'kiosk', channel: 'kiosk', status: 'answered', score, comment: str(p.comment, 1000),
          contact_id: contactId, phone: phone || null, sent_at: createdAt.toISOString(), answered_at: createdAt.toISOString(), expires_at: nowIso,
        }).select('id').single()
        if (!svErr && sv) patch.survey_id = (sv as { id: string }).id
        else if (svErr) console.error('[kiosk] survey insert failed:', svErr.message)
      }
      result.thanks = true
    }

    if (input.mode === 'catalog' && product && phone) {
      const caption = `${fieldWaText(lang, 'catalog_intro', { business: business || '—' })}\n\n${productCaption(product, normLang(lang))}`
      const messageKind: KindMessage = { kind: 'kiosk_product', params: [name || '', product.name, formatMoney(Number(product.price) || 0, product.currency, normLang(lang)), product.product_url || ''] }
      const s = stale ? { ok: false, error: 'stale' } : product.image_url
        ? await sendImage({ userId: d.user_id, phone, imageUrl: product.image_url, caption, instanceId: d.instance_id, contactId, messageKind })
        : await sendText({ userId: d.user_id, phone, text: caption, instanceId: d.instance_id, contactId, messageKind })
      result.message_sent = s.ok
      if (!s.ok) {
        result.message_error = s.error
        if (!stale) {
          await tellMessageFailed(db, d)
          result.chat_url = await chatLink(d, product.name)
        }
      }
    }

    await db.from('kiosk_submissions').update({ ...patch, result, status: 'done' }).eq('id', subId)
    return { ok: true, result }
  } catch (e) {
    // Not applied: release the claim so the tablet's retry runs it again.
    await db.from('kiosk_submissions').delete().eq('id', subId)
    throw e
  }
}

/** Dashboard stats for one device (last 30 days). */
export async function deviceStats(db: DB, ownerId: string, deviceId: string) {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const [stats, recent] = await Promise.all([
    db.rpc('kiosk_device_stats', { p_user: ownerId, p_device: deviceId, p_since: since }),
    db.from('kiosk_submissions').select('id, mode, status, name, phone, score, comment, result, created_at, client_created_at, product:commerce_products(name)')
      .eq('user_id', ownerId).eq('device_id', deviceId).gte('created_at', since).order('created_at', { ascending: false }).order('id').limit(50),
  ])
  const { avg_score, ...totals } = (check(stats) as { checkin: number; loyalty: number; feedback: number; catalog: number; offline_synced: number; avg_score: number | null }[])[0]
  return { totals, avg_score: avg_score === null ? null : Number(avg_score), recent: check(recent) || [] }
}
