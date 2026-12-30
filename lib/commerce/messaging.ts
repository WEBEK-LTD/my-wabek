// Sending commerce messages to a customer on WhatsApp (order summaries, status
// updates, payment links, reminders, product cards). Server-side only.
//
// Instance: the order's number when known, else the account's default
// connected number. WhatsApp Web numbers get plain text. Cloud API numbers get
// text inside the 24-hour window; outside it only an approved template can be
// delivered — the account picks one per message kind in Commerce settings
// (body variables {{1}} customer name, {{2}} order number, {{3}} amount,
// {{4}} link or date), or on the settings page of the area that passes a
// `messageKind`. Without a template the send returns 'outside_window'
// and the dashboard shows it on the order timeline.
import { supabaseAdmin } from '@/lib/supabase'
import { smartSend, smartSendWAWeb, smartSendMedia, resolveProvider, checkSendAllowed, emitMessageSent, isInWindow } from '@/lib/wa-smart-send'
import { GRAPH_BASE_URL, cleanTemplateText, metaRecipient } from '@/lib/whatsapp'
import type { KindMessage } from '@/lib/wa-message-kinds'
import { insertMessage } from '@/lib/message-insert'
import { waAddress } from '@/lib/channels/types'
import { insertCodedNotification, type NotificationCode } from '@/lib/notification-codes'
import { teamAudience } from '@/lib/team-recipients'
import { recordVisible } from '@/lib/governance/scope'
import { wellFormedFetch } from '@/lib/well-formed'

type Instance = { id: string; user_id?: string; instance_type?: string; type?: string; phone_number_id?: string | null; access_token?: string | null; waba_id?: string | null; status?: string; is_default?: boolean }

const CONNECTED = ['connected', 'active', 'open', 'ready']

/** The number to send from: the preferred one when it is the owner's, else the default connected one. */
export async function pickInstance(userId: string, preferredId?: string | null): Promise<Instance | null> {
  const db = supabaseAdmin()
  if (preferredId) {
    const { data } = await db.from('whatsapp_instances').select('*').eq('id', preferredId).eq('user_id', userId).maybeSingle()
    if (data) return data as Instance
  }
  const { data: rows } = await db.from('whatsapp_instances').select('*').eq('user_id', userId).order('created_at', { ascending: true }).limit(50)
  const list = (rows || []) as Instance[]
  return list.find(i => i.is_default && CONNECTED.includes(String(i.status))) || list.find(i => CONNECTED.includes(String(i.status))) || list[0] || null
}

export interface SendResult { ok: boolean; messageId?: string | null; method?: string; error?: string }

/** `params`: the values of this message in their fixed order; the template gets as many of them as it has variables. */
export interface TemplateChoice { name: string; language?: string; params: string[] }

/** Body values for the account's own template. Meta refuses a send whose number of values is not the template's. */
async function templateBody(userId: string, inst: Instance, tpl: TemplateChoice): Promise<unknown[]> {
  const { templateVariables } = await import('@/lib/journeys/template-text')
  const names = await templateVariables(userId, inst, { name: tpl.name, language: tpl.language || 'en' })
  const parameters = (names ? tpl.params.slice(0, names.length) : tpl.params).map((v, i) => {
    const name = names?.[i]
    return { type: 'text', ...(name && !/^\d+$/.test(name) ? { parameter_name: name } : {}), text: cleanTemplateText(String(v || '').replace(/ {2,}/g, ' ')) || '-' }
  })
  return parameters.length ? [{ type: 'body', parameters }] : []
}

/** Text to a customer (template outside the Cloud API window when one is configured). */
export async function sendText(p: {
  userId: string; phone: string; text: string; instanceId?: string | null; contactId?: string | null
  template?: TemplateChoice | null; messageKind?: KindMessage; sentBy?: string
}): Promise<SendResult> {
  const inst = await pickInstance(p.userId, p.instanceId)
  if (!inst) return { ok: false, error: 'no_instance' }
  const phone = waAddress(p.phone)
  if (phone.length < 7) return { ok: false, error: 'invalid_phone' }
  try {
    if (resolveProvider(inst) === 'wa_web') {
      const r = await smartSendWAWeb({ userId: p.userId, instanceId: inst.id, to: phone, text: p.text, contactId: p.contactId, source: 'commerce', sentBy: p.sentBy })
      return { ok: !r.error, messageId: r.messageId, method: 'wa_web', error: r.error }
    }
    const tpl = p.template && /^[a-z0-9_]{1,512}$/.test(p.template.name) ? p.template : null
    const r = await smartSend({
      userId: p.userId, instanceId: inst.id, phoneNumberId: String(inst.phone_number_id || ''), accessToken: String(inst.access_token || ''),
      to: phone, text: p.text, contactId: p.contactId, source: 'notification', sentBy: p.sentBy, messageKind: p.messageKind,
      ...(tpl ? {
        templateNameOverride: tpl.name, templateLanguage: tpl.language || 'en',
        templateComponents: await templateBody(p.userId, inst, tpl),
      } : {}),
    })
    return { ok: !r.error, messageId: r.messageId, method: r.method, error: r.error }
  } catch (e) {
    console.error('[commerce] send failed:', (e as Error)?.message)
    return { ok: false, error: 'send_failed' }
  }
}

/** Image with caption (product card). Falls back to text when the image cannot be sent. */
export async function sendImage(p: { userId: string; phone: string; imageUrl: string; caption: string; instanceId?: string | null; contactId?: string | null; messageKind?: KindMessage; sentBy?: string }): Promise<SendResult> {
  const inst = await pickInstance(p.userId, p.instanceId)
  if (!inst) return { ok: false, error: 'no_instance' }
  // Outside the window an official number cannot send the image, only the account's template.
  if (p.messageKind && resolveProvider(inst) === 'cloud_api' && !(await isInWindow(p.userId, p.phone, inst.id))) {
    return sendText({ userId: p.userId, phone: p.phone, text: p.caption, instanceId: inst.id, contactId: p.contactId, messageKind: p.messageKind, sentBy: p.sentBy })
  }
  const r = await smartSendMedia({ userId: p.userId, instance: inst, to: p.phone, mediaUrl: p.imageUrl, mediaType: 'image', caption: p.caption, contactId: p.contactId, source: 'commerce', sentBy: p.sentBy })
  if (!r.error) return { ok: true, messageId: r.messageId, method: 'media' }
  if (r.error === 'outside_window') return { ok: false, error: 'outside_window' }
  return sendText({ userId: p.userId, phone: p.phone, text: p.caption, instanceId: inst.id, contactId: p.contactId, sentBy: p.sentBy })
}

/**
 * Cloud API interactive message (product / product_list / button). Only inside
 * the 24-hour window. Returns { ok: false, error: 'not_cloud_api' } for WA Web
 * numbers so the caller can fall back to a rich card.
 */
export async function sendInteractive(p: {
  userId: string; phone: string; interactive: Record<string, unknown>; preview: string
  instanceId?: string | null; contactId?: string | null; sentBy?: string
}): Promise<SendResult> {
  const inst = await pickInstance(p.userId, p.instanceId)
  if (!inst) return { ok: false, error: 'no_instance' }
  if (resolveProvider(inst) !== 'cloud_api' || !inst.phone_number_id || !inst.access_token) return { ok: false, error: 'not_cloud_api' }
  const phone = waAddress(p.phone)
  const guard = await checkSendAllowed(p.userId, phone)
  if (!guard.allowed) return { ok: false, error: guard.code || 'blocked' }
  if (!(await isInWindow(p.userId, phone, inst.id))) return { ok: false, error: 'outside_window' }
  try {
    const r = await wellFormedFetch(`${GRAPH_BASE_URL}/${inst.phone_number_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${inst.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...metaRecipient(phone), type: 'interactive', interactive: p.interactive }),
    })
    const data = await r.json().catch(() => ({})) as { messages?: { id?: string }[]; error?: { message?: string } }
    if (!r.ok) return { ok: false, error: data?.error?.message || 'meta_error' }
    const messageId = data.messages?.[0]?.id || null
    const saved = await insertMessage({
      user_id: p.userId, instance_id: inst.id, contact_id: p.contactId || null, wa_message_id: messageId,
      direction: 'outbound', type: 'interactive', content: p.preview, status: 'sent',
      meta: { method: 'interactive', source: 'commerce', ...(p.sentBy ? { sent_by: p.sentBy } : {}) },
    })
    if (!saved.error) await emitMessageSent({ userId: p.userId, instanceId: inst.id, to: phone, messageId, rowId: saved.id, contactId: p.contactId, type: 'interactive', content: p.preview, source: 'commerce', method: 'interactive' })
    return { ok: true, messageId, method: 'interactive' }
  } catch (e) {
    console.error('[commerce] interactive send failed:', (e as Error)?.message)
    return { ok: false, error: 'send_failed' }
  }
}

// ── Account notifications (bell) ─────────────────────────────────────────────

/** Bell notification for the owner and every team member with commerce access. Never throws. */
export async function notifyAccount(ownerId: string, p: {
  code: Extract<NotificationCode, `commerce_${string}`>
  type: 'info' | 'success' | 'warning'
  title: string; body: string; link: string
  params: Record<string, string | number>
  /** Restrict to the owner + team admins (e.g. approvals). */
  managersOnly?: boolean
  /** About one order: only members who may see it are told. */
  orderId?: string
}): Promise<void> {
  try {
    const recipients = new Set<string>([ownerId])
    const audience = await teamAudience(ownerId, 'commerce', null, undefined, 'view', p.orderId ? access => recordVisible(access, 'order', p.orderId) : undefined).catch(() => null)
    if (audience && !p.managersOnly) audience.allowed.forEach(id => recipients.add(id))
    for (const userId of recipients) {
      await insertCodedNotification({ userId, type: p.type, code: p.code, params: p.params, title: p.title, body: p.body, link: p.link })
    }
  } catch (e) {
    console.error('[commerce] notify failed:', (e as Error)?.message)
  }
}
