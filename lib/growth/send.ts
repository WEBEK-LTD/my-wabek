// Sending a growth message (quote link, points balance, reminders…) from the
// account's WhatsApp number. Plan message limits, opt-out and blocked flags
// are applied by smartSend / smartSendWAWeb (lib/wa-smart-send.ts).
//
// Cloud API numbers can only send plain text inside the 24-hour window. For
// proactive messages (reminders, campaigns) the account can name an approved
// template with ONE body variable in Settings → Messaging; our text is passed
// as {{1}}. Without one, a send outside the window fails with
// `outside_window` and the caller records it.
import { supabaseAdmin } from '@/lib/supabase'
import { resolveProvider, smartSend, smartSendWAWeb, phoneVariants } from '@/lib/wa-smart-send'
import type { GrowthSettings } from './settings'
import { digits } from './core/loyalty-core'

export interface GrowthSendResult {
  ok: boolean; messageId?: string | null; error?: string; code?: string
  /** Provider code of a failure, for failureReason() in lib/message-logs/reasons.ts. */
  errorCode?: string
}

type Instance = { id: string; user_id: string; status?: string; is_default?: boolean; instance_type?: string; type?: string; phone_number?: string | null; phone_number_id?: string; access_token?: string }

/** The number to send from: the one chosen in growth settings, else the default connected one. */
export async function pickInstance(userId: string, preferredId?: string | null): Promise<Instance | null> {
  const db = supabaseAdmin()
  const { data } = await db.from('whatsapp_instances')
    .select('id, user_id, status, is_default, instance_type, type, phone_number, phone_number_id, access_token, created_at')
    .eq('user_id', userId).eq('status', 'connected')
    .order('created_at', { ascending: true }).limit(20)
  const rows = (data || []) as Instance[]
  return (preferredId && rows.find(r => r.id === preferredId)) || rows.find(r => r.is_default) || rows[0] || null
}

export async function findContact(userId: string, phone: string): Promise<{ id: string; name: string | null; variables: Record<string, unknown> | null } | null> {
  const { data } = await supabaseAdmin().from('contacts').select('id, name, variables')
    .eq('user_id', userId).in('phone', phoneVariants(phone)).limit(1)
  const c = data?.[0]
  return c ? { id: c.id, name: c.name, variables: (c.variables && typeof c.variables === 'object' ? c.variables : null) as Record<string, unknown> | null } : null
}

/** `id` when it is still a contact of the account: a quote or a referral code can outlive the contact it was made for, and a message stored for nobody shows in no chat. */
async function livingContact(userId: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const { data, error } = await supabaseAdmin().from('contacts').select('id').eq('id', id).eq('user_id', userId).maybeSingle()
  return error ? id : data?.id || null
}

export async function sendGrowthMessage(p: {
  userId: string
  phone: string
  text: string
  settings: GrowthSettings
  contactId?: string | null
  /** true for replies to a message the customer just sent (always inside the window). */
  reply?: boolean
  instance?: Instance | null
  kind: string
  /** QR numbers: longest wait for the WhatsApp Web server (as in smartSendWAWeb). */
  timeoutMs?: number
}): Promise<GrowthSendResult> {
  const phone = digits(p.phone)
  if (phone.length < 7) return { ok: false, error: 'Invalid phone number', code: 'invalid_phone' }
  const inst = p.instance || await pickInstance(p.userId, p.settings.messaging.instance_id)
  if (!inst) return { ok: false, error: 'No connected WhatsApp number', code: 'no_instance' }
  const contactId = await livingContact(p.userId, p.contactId) || (await findContact(p.userId, phone))?.id || null
  try {
    if (resolveProvider(inst) === 'wa_web') {
      const r = await smartSendWAWeb({ userId: p.userId, instanceId: inst.id, to: phone, text: p.text, contactId, source: 'automation', extraMeta: { growth: p.kind }, timeoutMs: p.timeoutMs })
      return r.error ? { ok: false, error: r.error, code: r.blocked || 'send_failed', errorCode: r.errorCode } : { ok: true, messageId: r.messageId }
    }
    const tpl = p.reply ? '' : p.settings.messaging.template_name
    const r = await smartSend({
      userId: p.userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id || '', accessToken: inst.access_token || '',
      to: phone, text: p.text, contactId, source: 'automation', extraMeta: { growth: p.kind },
      ...(tpl ? {
        templateNameOverride: tpl,
        templateLanguage: p.settings.messaging.template_language || undefined,
        templateComponents: [{ type: 'body', parameters: [{ type: 'text', text: p.text }] }],
      } : {}),
    })
    if (r.error) return { ok: false, error: r.error, code: r.blocked || (r.error === 'outside_window' ? 'outside_window' : 'send_failed'), errorCode: r.errorCode }
    return { ok: true, messageId: r.messageId }
  } catch (e) {
    console.error(`[growth/send] ${p.kind} failed:`, (e as Error)?.message)
    return { ok: false, error: 'Send failed', code: 'send_failed' }
  }
}

export { publicBaseUrl } from './urls'
