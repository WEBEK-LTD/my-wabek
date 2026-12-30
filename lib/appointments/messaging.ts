// CRM scheduling — WhatsApp messages to the account's customers. Server-side.
//
// Sends through the number chosen in appointment settings (else the account's
// first connected number), behind the usual send guard (plan message limit,
// opt-out / blocked contacts):
//   WhatsApp Web → plain text (numbered menus)
//   Cloud API    → text / interactive list inside the 24 h window; outside it
//                  only an approved template can be sent: the one set in
//                  settings (wa_template_name, body {{1}} name, {{2}} service,
//                  {{3}} date+time) or the account's template of `messageKind`.
import { symbolOrder } from '@/lib/symbol-order'
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { smartSend, smartSendWAWeb, smartSendMedia, resolveProvider, checkSendAllowed, emitMessageSent, isInWindow } from '@/lib/wa-smart-send'
import { GRAPH_BASE_URL, metaRecipient } from '@/lib/whatsapp'
import { insertMessage } from '@/lib/message-insert'
import type { KindMessage } from '@/lib/wa-message-kinds'
import { appBaseUrl } from '@/lib/email'
import { WA_TEXT, type WaKey } from '@/locales/dashboard/appointments/whatsapp'
import { wellFormedBody } from '@/lib/well-formed'
import { waAddress } from '@/lib/channels/types'

type DB = ReturnType<typeof supabaseAdmin>
export type Lang = 'en' | 'ar' | 'fr' | 'tr'
const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']

export interface Instance {
  id: string; user_id?: string; instance_type?: string; type?: string; status?: string
  phone_number_id?: string | null; access_token?: string | null
}

export function waText(lang: Lang, key: WaKey, vars: Record<string, string | number | null | undefined> = {}): string {
  const s = (WA_TEXT[lang] || WA_TEXT.en)[key] ?? WA_TEXT.en[key]
  const v = (k: string) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k]))
  // A line that is only a symbol and an unknown value ("📍 " of an event without a place) is left out.
  return s.replace(/^[^\w\s{]+ \{(\w+)\}\n/gm, (m, k) => (v(k) ? m : '')).replace(/\{(\w+)\}/g, (_, k) => v(k))
}

const INTL: Record<Lang, string> = { en: 'en-GB', ar: 'ar-u-nu-latn', fr: 'fr-FR', tr: 'tr-TR' }

/** "Tue 15 Dec, 10:30" in the business time zone and the message language. */
export function fmtWhen(ms: number | string | Date, tz: string, lang: Lang): string {
  const d = new Date(ms)
  try {
    return new Intl.DateTimeFormat(INTL[lang], { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d)
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  }
}
export function fmtDay(dateKey: string, lang: Lang): string {
  try {
    return new Intl.DateTimeFormat(INTL[lang], { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(dateKey + 'T12:00:00Z'))
  } catch { return dateKey }
}
export function fmtTime(ms: number, tz: string, lang: Lang): string {
  try { return new Intl.DateTimeFormat(INTL[lang], { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(ms)) } catch { return '' }
}
export function fmtMoney(amount: number, currency: string, lang: Lang): string {
  try { return symbolOrder(new Intl.NumberFormat(INTL[lang], { style: 'currency', currency }).format(amount)) } catch { return `${amount} ${currency}` }
}

/** Message language: the account setting, else the owner's profile language. */
export async function messageLang(db: DB, userId: string, setting?: string | null): Promise<Lang> {
  if (setting && (LANGS as string[]).includes(setting)) return setting as Lang
  const { data } = await db.from('users').select('language').eq('id', userId).maybeSingle()
  const l = (data as { language?: string } | null)?.language
  return l && (LANGS as string[]).includes(l) ? (l as Lang) : 'en'
}

const CONNECTED = ['connected', 'active', 'open', 'ready']
const INSTANCE_COLS = 'id,user_id,instance_type,type,status,phone_number_id,access_token'

export const isConnected = (i: { status?: string | null }) => CONNECTED.includes(String(i.status || ''))

/** The number that sends scheduling messages: the chosen one, else the first connected. */
export async function pickInstance(db: DB, userId: string, preferredId?: string | null): Promise<Instance | null> {
  if (preferredId) {
    const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('id', preferredId).eq('user_id', userId).maybeSingle()
    if (data) return data as Instance
  }
  const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('user_id', userId).in('status', CONNECTED).order('created_at').limit(1)
  return (data?.[0] as Instance) || null
}

export const publicUrl = (path: string) => `${appBaseUrl()}${path}`

export interface SendResult { ok: boolean; error?: string; /** Reason code of the send (lib/message-logs/reasons.ts). */ code?: string; messageId?: string | null }

/**
 * Sends `text` to a customer. `template` = values for the account's
 * out-of-window template, `messageKind` = the same for a message that has its
 * own template (both Cloud API only).
 */
export async function sendCustomerText(p: {
  db: DB; userId: string; instance: Instance | null; phone: string; text: string; contactId?: string | null
  template?: { name?: string | null; lang?: string | null; params: string[] }; messageKind?: KindMessage
  /** Merged into messages.meta. */
  extraMeta?: Record<string, unknown>
}): Promise<SendResult> {
  const inst = p.instance
  if (!inst) return { ok: false, error: 'no_instance' }
  const to = waAddress(p.phone)
  if (to.length < 7) return { ok: false, error: 'invalid_phone' }
  try {
    if (resolveProvider(inst) === 'wa_web') {
      const r = await smartSendWAWeb({ userId: p.userId, instanceId: inst.id, to, text: p.text, contactId: p.contactId, source: 'appointments', extraMeta: p.extraMeta })
      return { ok: !r.error, error: r.error, code: r.errorCode, messageId: r.messageId }
    }
    const tpl = p.template?.name ? p.template : null
    const r = await smartSend({
      userId: p.userId, instanceId: inst.id, phoneNumberId: String(inst.phone_number_id || ''), accessToken: String(inst.access_token || ''),
      to, text: p.text, contactId: p.contactId, source: 'automation', extraMeta: { source: 'appointments', ...p.extraMeta }, messageKind: p.messageKind,
      ...(tpl ? {
        templateNameOverride: tpl.name as string,
        templateLanguage: tpl.lang || 'en',
        templateComponents: [{ type: 'body', parameters: tpl.params.map(text => ({ type: 'text', text })) }],
      } : {}),
    })
    return { ok: !r.error, error: r.error, code: r.errorCode, messageId: r.messageId }
  } catch (e) {
    console.error('[appointments] send failed:', (e as Error)?.message)
    return { ok: false, error: 'send_failed' }
  }
}

export interface ListOption { id: string; title: string; description?: string }

/**
 * A numbered menu. Cloud API inside the window → an interactive list (max 10
 * rows); otherwise the same options as numbered text lines (WhatsApp Web).
 * Replies are matched by number or by the row id (see wa-inbound.ts).
 */
export async function sendCustomerMenu(p: {
  db: DB; userId: string; instance: Instance | null; phone: string; contactId?: string | null
  lang: Lang; header: string; options: ListOption[]; footer?: string
}): Promise<SendResult> {
  const inst = p.instance
  if (!inst) return { ok: false, error: 'no_instance' }
  const to = waAddress(p.phone)
  const numbered = `${p.header}\n\n${p.options.map((o, i) => `${i + 1}. ${o.title}${o.description ? ` — ${o.description}` : ''}`).join('\n')}${p.footer ? `\n\n${p.footer}` : ''}`
  if (resolveProvider(inst) === 'wa_web' || p.options.length > 10 || !inst.phone_number_id || !inst.access_token) {
    return sendCustomerText({ db: p.db, userId: p.userId, instance: inst, phone: to, text: numbered, contactId: p.contactId })
  }
  const guard = await checkSendAllowed(p.userId, to, {})
  if (!guard.allowed) return { ok: false, error: guard.error }
  if (!(await isInWindow(p.userId, to, inst.id))) {
    return sendCustomerText({ db: p.db, userId: p.userId, instance: inst, phone: to, text: numbered, contactId: p.contactId })
  }
  try {
    const { data } = await axios.post(`${GRAPH_BASE_URL}/${inst.phone_number_id}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipient(to),
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: p.header.slice(0, 1024) },
        ...(p.footer ? { footer: { text: p.footer.slice(0, 60) } } : {}),
        action: {
          button: waText(p.lang, 'list_button').slice(0, 20),
          sections: [{
            title: waText(p.lang, 'list_button').slice(0, 24),
            rows: p.options.map((o, i) => ({
              id: o.id.slice(0, 200),
              title: `${i + 1}. ${o.title}`.slice(0, 24),
              ...(o.description ? { description: o.description.slice(0, 72) } : {}),
            })),
          }],
        },
      },
    }, { headers: { Authorization: `Bearer ${inst.access_token}` }, transformRequest: wellFormedBody, timeout: 15000 })
    const messageId: string | null = data?.messages?.[0]?.id || null
    const saved = await insertMessage({
      user_id: p.userId, instance_id: inst.id, contact_id: p.contactId || null, wa_message_id: messageId,
      direction: 'outbound', type: 'interactive', content: numbered, status: 'sent',
      meta: { method: 'interactive', source: 'appointments' },
    })
    if (!saved.error) await emitMessageSent({ userId: p.userId, instanceId: inst.id, to, messageId, rowId: saved.id, contactId: p.contactId, type: 'interactive', content: numbered, source: 'appointments', method: 'interactive' })
    return { ok: true, messageId }
  } catch (e) {
    const err = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message
    console.error('[appointments] interactive list failed, falling back to text:', err || (e as Error)?.message)
    return sendCustomerText({ db: p.db, userId: p.userId, instance: inst, phone: to, text: numbered, contactId: p.contactId })
  }
}

/** An image (e.g. a ticket QR) with a caption; falls back to the caption text. */
export async function sendCustomerImage(p: {
  db: DB; userId: string; instance: Instance | null; phone: string; imageUrl: string; caption: string; contactId?: string | null; messageKind?: KindMessage
}): Promise<SendResult> {
  if (!p.instance) return { ok: false, error: 'no_instance' }
  const text = { db: p.db, userId: p.userId, instance: p.instance, phone: p.phone, text: p.caption, contactId: p.contactId, messageKind: p.messageKind }
  // Outside the window an official number cannot send the image, only the account's template.
  if (p.messageKind && resolveProvider(p.instance) === 'cloud_api' && !(await isInWindow(p.userId, p.phone, p.instance.id))) return sendCustomerText(text)
  try {
    const r = await smartSendMedia({
      userId: p.userId, instance: p.instance as Parameters<typeof smartSendMedia>[0]['instance'], to: p.phone, mediaUrl: p.imageUrl,
      mediaType: 'image', mimeType: 'image/png', caption: p.caption, contactId: p.contactId, source: 'appointments',
    })
    if (!r.error) return { ok: true, messageId: r.messageId }
  } catch (e) {
    console.error('[appointments] image send failed:', (e as Error)?.message)
  }
  return sendCustomerText(text)
}
