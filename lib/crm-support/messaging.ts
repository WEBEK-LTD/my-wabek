// WhatsApp sends for the support features (ticket status updates, surveys,
// signing links, reminders). Picks the account's number, goes through the
// existing send paths (plan limit, opt-out, 24h window, message row).
import { supabaseAdmin } from '../supabase'
import { GRAPH_BASE_URL, metaRecipient } from '../whatsapp'
import { checkSendAllowed, emitMessageSent, isInWindow, resolveProvider, smartSend, smartSendWAWeb, type SmartSendResult } from '../wa-smart-send'
import { insertMessage } from '../message-insert'
import type { KindMessage } from '../wa-message-kinds'
import { wellFormedFetch } from '../well-formed'
import { waAddress } from '../channels/types'

export interface CrmInstance {
  id: string
  user_id: string
  instance_type?: string
  type?: string
  phone_number_id?: string | null
  access_token?: string | null
  status?: string | null
  is_default?: boolean | null
}

/** The number to send from: `preferredId` when it is the owner's, else the default / first connected one. */
export async function pickInstance(ownerId: string, preferredId?: string | null): Promise<CrmInstance | null> {
  const db = supabaseAdmin()
  const { data } = await db.from('whatsapp_instances')
    .select('id, user_id, instance_type, type, phone_number_id, access_token, status, is_default')
    .eq('user_id', ownerId).limit(50)
  const rows = (data || []) as CrmInstance[]
  if (!rows.length) return null
  if (preferredId) {
    const hit = rows.find(r => r.id === preferredId)
    if (hit) return hit
  }
  const connected = rows.filter(r => r.status === 'connected' || r.status === 'active')
  return connected.find(r => r.is_default) || connected[0] || rows.find(r => r.is_default) || rows[0]
}

export const providerOf = (i: CrmInstance) => resolveProvider({ instance_type: i.instance_type, type: i.type })

export interface CrmSendResult { ok: boolean; messageId: string | null; error?: string; /** Short code of a failure (opted_out, plan_limit, outside_window …) when there is one. */ code?: string; instanceId?: string; channel?: 'cloud_api' | 'wa_web' }

/** Plain text to a phone from the account's number. Never throws. */
export async function sendCrmText(p: {
  ownerId: string
  to: string
  text: string
  /** Automatic message: outside the 24h window the account's template for this kind is sent (official numbers). */
  messageKind?: KindMessage
  instanceId?: string | null
  contactId?: string | null
  sentBy?: string
  /** A person wrote this text, so AI reviews read it. Otherwise it is stored as automated (status update, survey, link). */
  typed?: boolean
}): Promise<CrmSendResult> {
  const extraMeta = { automated: !p.typed }
  try {
    const inst = await pickInstance(p.ownerId, p.instanceId)
    if (!inst) return { ok: false, messageId: null, error: 'no_instance' }
    const channel = providerOf(inst)
    let r: SmartSendResult
    if (channel === 'wa_web') {
      r = await smartSendWAWeb({ userId: p.ownerId, instanceId: inst.id, to: p.to, text: p.text, contactId: p.contactId || null, source: 'support_reply', sentBy: p.sentBy, extraMeta })
    } else {
      if (!inst.phone_number_id || !inst.access_token) return { ok: false, messageId: null, error: 'instance_not_configured', instanceId: inst.id, channel }
      r = await smartSend({
        userId: p.ownerId, instanceId: inst.id, phoneNumberId: inst.phone_number_id, accessToken: inst.access_token,
        to: p.to, text: p.text, contactId: p.contactId || null, source: 'support_reply', messageKind: p.messageKind, sentBy: p.sentBy, extraMeta,
      })
    }
    return { ok: !r.error && !r.blocked, messageId: r.messageId, error: r.error, code: r.blocked || (/^[a-z][a-z0-9_]+$/.test(r.errorCode || '') ? r.errorCode : undefined), instanceId: inst.id, channel }
  } catch (e) {
    console.error('[crm] send failed:', e instanceof Error ? e.message : e)
    return { ok: false, messageId: null, error: 'send_failed' }
  }
}

/**
 * Cloud API interactive list (up to 10 rows) — used for CSAT 1–5 and NPS
 * 0–10. Only inside the 24h window (interactive messages are session
 * messages). Stores the outbound message row. Never throws.
 */
export async function sendCloudList(p: {
  ownerId: string
  instance: CrmInstance
  to: string
  contactId?: string | null
  body: string
  button: string
  rows: { id: string; title: string; description?: string }[]
}): Promise<CrmSendResult> {
  const { instance: inst } = p
  const to = waAddress(p.to)
  try {
    if (!inst.phone_number_id || !inst.access_token) return { ok: false, messageId: null, error: 'instance_not_configured' }
    const guard = await checkSendAllowed(p.ownerId, to)
    if (!guard.allowed) return { ok: false, messageId: null, error: guard.code || 'blocked' }
    if (!(await isInWindow(p.ownerId, to, inst.id))) return { ok: false, messageId: null, error: 'outside_window' }
    const rows = p.rows.slice(0, 10).map(r => ({ id: r.id.slice(0, 200), title: r.title.slice(0, 24), ...(r.description ? { description: r.description.slice(0, 72) } : {}) }))
    const res = await wellFormedFetch(`${GRAPH_BASE_URL}/${inst.phone_number_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${inst.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', recipient_type: 'individual', ...metaRecipient(to), type: 'interactive',
        interactive: { type: 'list', body: { text: p.body.slice(0, 1024) }, action: { button: p.button.slice(0, 20), sections: [{ title: p.button.slice(0, 24), rows }] } },
      }),
    })
    const json = await res.json().catch(() => ({})) as { messages?: { id: string }[]; error?: { message?: string } }
    if (!res.ok || !json.messages?.[0]?.id) {
      console.error('[crm] interactive send failed:', res.status, json.error?.message)
      return { ok: false, messageId: null, error: 'send_failed', instanceId: inst.id, channel: 'cloud_api' }
    }
    const waId = json.messages[0].id
    const row = await insertMessage({
      user_id: p.ownerId, instance_id: inst.id, contact_id: p.contactId || null, wa_message_id: waId,
      direction: 'outbound', type: 'interactive', content: p.body, status: 'sent', meta: { method: 'interactive', source: 'support_reply', automated: true },
    })
    if (!row.error) await emitMessageSent({ userId: p.ownerId, instanceId: inst.id, to, messageId: waId, rowId: row.id, contactId: p.contactId, type: 'interactive', content: p.body, source: 'support_reply', method: 'interactive' })
    return { ok: true, messageId: row.id || waId, instanceId: inst.id, channel: 'cloud_api' }
  } catch (e) {
    console.error('[crm] interactive send error:', e instanceof Error ? e.message : e)
    return { ok: false, messageId: null, error: 'send_failed' }
  }
}
