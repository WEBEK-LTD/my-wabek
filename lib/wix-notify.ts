// WhatsApp messages of Wix events: the app's webhook (/api/wix/webhook) and Wix
// Automations (/api/webhooks/wix) both send through deliverWix().
//
//  - Only from a connected number. While the account's number is down, orders and
//    bookings wait up to a day and go out once it is back (runWixQueue, from
//    /api/integrations/cron); cart reminders do not. The owner is told once per outage.
//  - One line in wix_notices per message, so it goes out once. A message that failed
//    for good keeps its line: later events of the same order do not start it again.
import { supabaseAdmin } from '@/lib/supabase'
import { smartSend, smartSendWAWeb, resolveProvider } from '@/lib/wa-smart-send'
import { settingObject } from '@/lib/settings'
import { failureReason, isFinalFailure } from '@/lib/message-logs/reasons'
import { logSendFailure } from '@/lib/message-logs/record'
import { storedForms } from '@/lib/integrations/util'
import { takeTurns } from '@/lib/take-turns'
import { teamAudience } from '@/lib/team-recipients'
import { notifyPerson } from '@/lib/crm-automation/notify'
import type { KindMessage } from '@/lib/wa-message-kinds'

export type Db = ReturnType<typeof supabaseAdmin>
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** Waits after a failure that may pass (the third failure is the last). */
const RETRY_AFTER = [5 * MINUTE, 30 * MINUTE]
/** Of no use hours later. */
const NOW_OR_NEVER = new Set(['abandoned_cart', 'back_in_stock'])
const NUMBER_DOWN = new Set(['no_instance', 'disconnected', 'wa_web_unreachable', 'number_not_registered', 'token_expired'])

export interface WixMessage {
  event: string
  /** Order, booking … it is about: of several waiting messages about one, only the last is sent. */
  entity: string
  dedupeKey: string
  to: string
  text: string
  kind?: KindMessage
  /** Start of the booking or event: a waiting message is dropped then. */
  startsAt?: string
}

export interface WixOutcome { status: 'sent' | 'waiting' | 'failed' | 'duplicate'; error?: string; blocked?: string; messageId?: string | null }

/** Texts and switches of the account; `instanceId`: the site's own older texts, under the account's. */
export async function wixSettings(db: Db, userId: string, instanceId?: string): Promise<{ templates: Record<string, string>; isOn: (event: string) => boolean }> {
  const keys = [`wix_templates_${userId}`, `wix_notify_enabled_${userId}`, ...(instanceId ? [`wix_templates_${instanceId}`] : [])]
  const { data, error } = await db.from('system_settings').select('key, value').in('key', keys)
  if (error) throw error
  const saved = new Map((data || []).map(r => [r.key as string, settingObject(r.value)]))
  const texts = (key: string) => Object.entries(saved.get(key) || {}).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1].trim())
  const enabled = saved.get(`wix_notify_enabled_${userId}`) || {}
  return {
    templates: Object.fromEntries([...texts(`wix_templates_${instanceId || ''}`), ...texts(`wix_templates_${userId}`)]),
    isOn: event => enabled[event] !== false,
  }
}

/**
 * The number Wix messages go out from: the account's main one. Not another one in
 * its place, customers would get their order news from a number they do not know.
 */
export function pickSender<T extends { status?: string | null; is_default?: boolean | null }>(numbers: T[]): T | null {
  const main = numbers.find(n => n.is_default)
  if (main) return main.status === 'connected' ? main : null
  return numbers.find(n => n.status === 'connected') || null
}

async function numbersOf(db: Db, userId: string): Promise<Row[]> {
  const { data, error } = await db.from('whatsapp_instances').select('*').eq('user_id', userId).order('created_at', { ascending: true })
  if (error) throw error
  return data || []
}

/** For the Wix pages: can messages go out now, and how many wait. */
export async function wixSendState(db: Db, userId: string): Promise<{ state: 'ok' | 'offline' | 'no_number'; phone: string | null; instance_id: string | null; waiting: number }> {
  const [numbers, { count }] = await Promise.all([
    numbersOf(db, userId),
    db.from('wix_notices').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'waiting'),
  ])
  const sender = pickSender(numbers)
  const shown = sender || numbers.find(n => n.is_default) || numbers[0]
  return { state: sender ? 'ok' : numbers.length ? 'offline' : 'no_number', phone: shown?.phone_number || null, instance_id: shown?.id || null, waiting: count || 0 }
}

/** The account's one contact with this number; contacts are not created for a notification. */
async function contactOf(db: Db, userId: string, phone: string): Promise<string | null> {
  const { data } = await db.from('contacts').select('id').eq('user_id', userId).in('phone', storedForms(phone)).limit(2)
  return data?.length === 1 ? (data[0].id as string) : null
}

export async function deliverWix(db: Db, userId: string, m: WixMessage): Promise<WixOutcome> {
  const { data: row, error } = await db.from('wix_notices')
    .insert({ user_id: userId, dedupe_key: m.dedupeKey, entity: m.entity, event: m.event, status: 'sending' }).select('id').single()
  if (error) {
    if (error.code === '23505') return { status: 'duplicate' }
    throw error
  }
  const starts = Date.parse(m.startsAt || '')
  const until = Math.min(Date.now() + DAY, Number.isFinite(starts) ? starts : Infinity)
  return attempt(db, userId, row.id as string, m, 0, NOW_OR_NEVER.has(m.event) ? 0 : until, pickSender(await numbersOf(db, userId)))
}

async function attempt(db: Db, userId: string, id: string, m: WixMessage, failures: number, until: number, sender: Row | null): Promise<WixOutcome> {
  const save = (patch: Row) => db.from('wix_notices').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  let error = 'no_instance'
  let blocked: string | undefined
  let message = 'No connected WhatsApp number'
  if (sender) {
    const p = { userId, instanceId: sender.id as string, to: m.to, text: m.text, contactId: await contactOf(db, userId, m.to), source: 'notification' as const, logFailure: false }
    const r = resolveProvider(sender) === 'wa_web'
      ? await smartSendWAWeb(p)
      : await smartSend({ ...p, phoneNumberId: sender.phone_number_id, accessToken: sender.access_token, messageKind: m.kind })
    if (!r.error) {
      await save({ status: 'sent', to_phone: null, payload: null, error: null, next_try_at: null })
      await numberBack(db, userId)
      return { status: 'sent', messageId: r.messageId }
    }
    error = String(r.errorCode || r.blocked || r.error)
    message = String(r.error)
    blocked = r.blocked
  }
  const down = NUMBER_DOWN.has(failureReason(error, message))
  if (down) await tellOwner(db, userId, sender)
  const wait = down ? 5 * MINUTE : isFinalFailure(error) || isFinalFailure(message) ? undefined : RETRY_AFTER[failures]
  if (wait !== undefined && Date.now() + wait < until) {
    const { event, entity, dedupeKey, to, text, kind } = m
    await save({
      status: 'waiting', to_phone: to, payload: { event, entity, dedupeKey, text, kind }, error, attempts: failures + (down ? 0 : 1),
      next_try_at: new Date(Date.now() + wait).toISOString(), expires_at: new Date(until).toISOString(),
    })
    return { status: 'waiting', error, blocked }
  }
  await giveUp(db, { id, user_id: userId, to_phone: m.to, payload: { text: m.text } }, error, message, sender?.id)
  return { status: 'failed', error, blocked }
}

/** The end of a message that was not sent: one line in the message logs, and nothing personal is kept here. */
async function giveUp(db: Db, row: Row, error: string, message: string, instanceId?: string | null) {
  await db.from('wix_notices').update({ status: 'failed', to_phone: null, payload: null, error, next_try_at: null, updated_at: new Date().toISOString() }).eq('id', row.id)
  await logSendFailure({ userId: row.user_id, source: 'notification', sourceMeta: { source: 'notification' }, to: row.to_phone, instanceId: instanceId || null, content: row.payload?.text || null, errorCode: error, errorMessage: message })
}

// ── The outage, told once ───────────────────────────────────────────────────
const outageKey = (userId: string) => `wix_outage_${userId}`

async function numberBack(db: Db, userId: string) {
  await db.from('system_settings').update({ value: { open: false, at: new Date().toISOString() }, updated_at: new Date().toISOString() })
    .eq('key', outageKey(userId)).eq('value->>open', 'true')
}

async function tellOwner(db: Db, userId: string, sender: Row | null) {
  try {
    const now = new Date().toISOString()
    const value = { open: true, at: now }
    const { error } = await db.from('system_settings').insert({ key: outageKey(userId), value, updated_at: now })
    if (error) {
      if (error.code !== '23505') throw error
      // Told already. A new outage counts a day after the last one, so a number that comes and goes does not mean a notice each time.
      const { data } = await db.from('system_settings').update({ value, updated_at: now })
        .eq('key', outageKey(userId)).eq('value->>open', 'false').lt('updated_at', new Date(Date.now() - DAY).toISOString()).select('key')
      if (!data?.length) return
    }
    const main = sender || (await numbersOf(db, userId)).find(n => n.is_default) || null
    const link = main ? `/dashboard/instances?reconnect=${main.id}` : '/dashboard/instances'
    const members = Array.from((await teamAudience(userId, 'integrations'))?.allowed || [])
    for (const to of [userId, ...members]) {
      await notifyPerson({
        ownerId: userId, to, channels: to === userId ? ['in_app', 'email'] : ['in_app'], type: 'warning', code: 'wix_number_down', params: {}, link,
        title: OUTAGE.title.en, body: OUTAGE.message.en, email: OUTAGE,
      })
    }
  } catch (e) {
    console.error('[wix] outage notice failed:', (e as Error)?.message)
  }
}

const OUTAGE = {
  title: {
    en: 'Your Wix messages are not going out',
    ar: 'رسائل متجرك على Wix لا تُرسل',
    fr: 'Vos messages Wix ne partent pas',
    tr: 'Wix mesajlarınız gönderilmiyor',
  },
  message: {
    en: 'Your WhatsApp number is not connected, so your Wix customers get no messages. Connect it: messages about orders and bookings of the last 24 hours will then be sent.',
    ar: 'رقم واتساب الخاص بك غير متصل، ولذلك لا تصل الرسائل إلى عملاء موقعك على Wix. أعد ربطه، وستُرسل بعدها رسائل الطلبات والحجوزات التي وصلت خلال آخر 24 ساعة.',
    fr: 'Votre numéro WhatsApp n’est pas connecté : vos clients Wix ne reçoivent aucun message. Connectez-le ; les messages des commandes et réservations des dernières 24 heures partiront alors.',
    tr: 'WhatsApp numaranız bağlı değil, bu yüzden Wix müşterilerinize mesaj gitmiyor. Numaranızı bağlayın; son 24 saatteki sipariş ve rezervasyon mesajları o zaman gönderilir.',
  },
}

// ── Waiting messages ────────────────────────────────────────────────────────
/** Send what waited (every 10 minutes, with the integrations cron). Returns how many went out. */
export async function runWixQueue(db: Db, budgetMs = 4000): Promise<number> {
  const until = Date.now() + budgetMs
  const now = () => new Date().toISOString()
  // Cut off while sending: nobody knows whether it went out, so not again.
  const { data: cut } = await db.from('wix_notices').select('id, user_id, to_phone, payload').eq('status', 'sending').lt('updated_at', new Date(Date.now() - 10 * MINUTE).toISOString()).limit(200)
  for (const row of cut || []) await giveUp(db, row, 'not_confirmed', 'The send was interrupted')
  await db.from('wix_notices').delete().in('status', ['sent', 'failed']).lt('updated_at', new Date(Date.now() - 180 * DAY).toISOString())

  const { data, error } = await db.from('wix_notices').select('*').eq('status', 'waiting').lte('next_try_at', now()).order('next_try_at', { ascending: true }).limit(500)
  if (error) throw error
  const due = (data || []) as Row[]
  due.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  const senders = new Map<string, Row | null>()
  for (const userId of Array.from(new Set(due.map(r => r.user_id as string)))) senders.set(userId, pickSender(await numbersOf(db, userId)))

  const late = (r: Row) => Date.parse(r.expires_at) <= Date.now()
  const down = due.filter(r => !late(r) && !senders.get(r.user_id))
  if (down.length) await db.from('wix_notices').update({ next_try_at: new Date(Date.now() + 5 * MINUTE).toISOString() }).in('id', down.map(r => r.id)).eq('status', 'waiting')
  for (const row of due.filter(late)) await giveUp(db, row, row.error || 'no_instance', 'Not sent in time')

  const ready = due.filter(r => !late(r) && senders.get(r.user_id))
  const newest = new Map(ready.map(r => [`${r.user_id}:${r.entity}`, r.id as string]))
  let sent = 0
  for (const row of takeTurns(ready, r => r.user_id as string)) {
    if (Date.now() >= until) break
    if (newest.get(`${row.user_id}:${row.entity}`) !== row.id) {
      await db.from('wix_notices').update({ status: 'failed', to_phone: null, payload: null, error: 'replaced', next_try_at: null, updated_at: now() }).eq('id', row.id).eq('status', 'waiting')
      continue
    }
    const { data: mine } = await db.from('wix_notices').update({ status: 'sending', updated_at: now() }).eq('id', row.id).eq('status', 'waiting').select('id')
    if (!mine?.length) continue
    const r = await attempt(db, row.user_id, row.id, { ...(row.payload as WixMessage), to: row.to_phone }, row.attempts || 0, Date.parse(row.expires_at), senders.get(row.user_id) || null)
    if (r.status === 'sent') sent++
  }
  return sent
}
