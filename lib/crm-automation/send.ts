// CRM automation — WhatsApp messages to a contact (rule action "send_whatsapp",
// sequence steps). Plan message limits, opt-out, blocked contacts and the
// messaging budget are applied by smartSend / smartSendWAWeb / smartSendMedia.
//
// Cloud API numbers: plain text and media only inside the 24-hour window;
// outside it the step's approved template is sent instead (body variables =
// `params`, or the message text as {{1}}). Without a template the send fails
// with `outside_window` and the caller records it. WhatsApp Web numbers have
// no window and no templates: the text (or the template's text) is sent.
import { resolveProvider, smartSend, smartSendMedia, smartSendWAWeb, isInWindow } from '@/lib/wa-smart-send'
import type { DB } from './server'

export interface SendInstance {
  id: string; user_id: string; status?: string; is_default?: boolean; instance_type?: string; type?: string
  phone_number_id?: string | null; access_token?: string | null
}

const CONNECTED = ['connected', 'active', 'open', 'ready']

/** The number to send from: the chosen one (if still connected), else the default / first connected one. */
export async function pickSendInstance(db: DB, ownerId: string, preferredId?: string | null): Promise<SendInstance | null> {
  const { data } = await db.from('whatsapp_instances')
    .select('id, user_id, status, is_default, instance_type, type, phone_number_id, access_token, created_at')
    .eq('user_id', ownerId).in('status', CONNECTED).order('created_at', { ascending: true }).limit(20)
  const rows = (data || []) as SendInstance[]
  return (preferredId && rows.find(r => r.id === preferredId)) || rows.find(r => r.is_default) || rows[0] || null
}

export interface OutMessage {
  kind: 'text' | 'template' | 'media'
  text?: string
  template?: { name: string; lang?: string | null; params?: string[] } | null
  media?: { url: string; type: string; caption?: string } | null
}

export interface SendOutcome { ok: boolean; code?: string; error?: string; method?: string; messageId?: string | null }

/** `meta.crm_*` keys tell the inbox / no-reply watch this was an automatic message. */
export async function sendToContact(p: {
  db: DB; ownerId: string; instance: SendInstance | null; phone: string; contactId: string | null; msg: OutMessage
  tag: { rule_id?: string; sequence_id?: string; step_id?: string }
}): Promise<SendOutcome> {
  const inst = p.instance
  // Never from another account's number, whatever the caller passed.
  if (!inst || inst.user_id !== p.ownerId) return { ok: false, code: 'no_instance', error: 'No connected WhatsApp number' }
  const to = String(p.phone || '').replace(/[^0-9]/g, '')
  if (to.length < 7) return { ok: false, code: 'invalid_phone', error: 'Invalid phone number' }
  const m = p.msg
  const text = (m.kind === 'media' ? m.media?.caption : m.text) || ''
  const source = p.tag.sequence_id ? 'crm_sequence' : 'automation'
  try {
    if (resolveProvider(inst) === 'wa_web') {
      if (m.kind === 'media' && m.media?.url) {
        const r = await smartSendMedia({ userId: p.ownerId, instance: inst, to, mediaUrl: m.media.url, mediaType: m.media.type, caption: m.media.caption, contactId: p.contactId, source })
        return r.error ? { ok: false, code: r.blocked || 'send_failed', error: r.error } : { ok: true, method: 'media', messageId: r.messageId }
      }
      const body = text || (m.template?.params || []).join(' ')
      if (!body.trim()) return { ok: false, code: 'empty', error: 'Nothing to send on a WhatsApp Web number' }
      const r = await smartSendWAWeb({ userId: p.ownerId, instanceId: inst.id, to, text: body, contactId: p.contactId, source, extraMeta: { crm_automation: p.tag } })
      return r.error ? { ok: false, code: r.blocked || 'send_failed', error: r.error } : { ok: true, method: 'wa_web', messageId: r.messageId }
    }

    // Cloud API
    const tpl = m.template?.name ? m.template : null
    const tplParams = tpl ? ((tpl.params && tpl.params.length ? tpl.params : text ? [text] : [])) : []
    const tplOpts = tpl ? {
      templateNameOverride: tpl.name,
      templateLanguage: tpl.lang || 'en',
      templateComponents: tplParams.length ? [{ type: 'body', parameters: tplParams.map(v => ({ type: 'text', text: (v || '-').slice(0, 1000) })) }] : [],
    } : {}

    if (m.kind === 'media' && m.media?.url) {
      if (await isInWindow(p.ownerId, to, inst.id)) {
        const r = await smartSendMedia({ userId: p.ownerId, instance: inst, to, mediaUrl: m.media.url, mediaType: m.media.type, caption: m.media.caption, contactId: p.contactId, source })
        return r.error ? { ok: false, code: r.blocked || (r.error === 'outside_window' ? 'outside_window' : 'send_failed'), error: r.error } : { ok: true, method: 'media', messageId: r.messageId }
      }
      if (!tpl) return { ok: false, code: 'outside_window', error: 'The 24-hour window is closed and the step has no approved template' }
    }
    const forceTemplate = m.kind === 'template' || m.kind === 'media'
    const r = await smartSend({
      userId: p.ownerId, instanceId: inst.id, phoneNumberId: String(inst.phone_number_id || ''), accessToken: String(inst.access_token || ''),
      to, text: text || tplParams.join(' '), contactId: p.contactId, source: 'automation', extraMeta: p.tag.sequence_id ? { sequence_id: p.tag.sequence_id } : undefined, forceTemplate: forceTemplate && !!tpl, ...tplOpts,
    })
    if (r.error) return { ok: false, code: r.blocked || (r.error === 'outside_window' ? 'outside_window' : 'send_failed'), error: r.error }
    return { ok: true, method: r.method, messageId: r.messageId }
  } catch (e) {
    console.error('[crm-automation] send failed:', (e as Error)?.message)
    return { ok: false, code: 'send_failed', error: 'Send failed' }
  }
}
