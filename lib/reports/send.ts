// Delivery of the weekly report / morning brief to ONE person of the account:
// in-app bell, mobile push, email and WhatsApp to the person's own number.
// Never throws; returns the status per channel.
import { supabaseAdmin } from '@/lib/supabase'
import { insertCodedNotification, type NotificationCode } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { sendEmail } from '@/lib/email'
import { smartSend, smartSendWAWeb, resolveProvider } from '@/lib/wa-smart-send'
import type { DB } from './server'

export type Channel = 'in_app' | 'push' | 'email' | 'whatsapp'
export type ChannelResult = { status: 'sent' | 'failed' | 'skipped'; error?: string }

const CONNECTED = ['connected', 'active', 'open', 'ready']

export async function pickInstance(db: DB, ownerId: string, preferred: string | null) {
  const cols = 'id, user_id, instance_type, type, status, phone_number_id, access_token'
  if (preferred) {
    const { data } = await db.from('whatsapp_instances').select(cols).eq('id', preferred).eq('user_id', ownerId).maybeSingle()
    if (data) return data
  }
  const { data } = await db.from('whatsapp_instances').select(cols).eq('user_id', ownerId).in('status', CONNECTED).order('created_at').limit(1)
  return data?.[0] || null
}

/**
 * WhatsApp to a team member's own number from the account's number. WhatsApp
 * Web: plain text. Cloud API: text inside the 24 h window, else the approved
 * template (params in order) when one is set; otherwise skipped with a reason.
 * Counts against the plan's message limit like any other send.
 */
export async function sendWhatsApp(p: {
  db: DB; ownerId: string; instanceId: string | null; phone: string; text: string
  template?: { name: string | null; lang: string | null; params: string[] }
}): Promise<ChannelResult> {
  const to = p.phone.replace(/[^0-9]/g, '')
  if (to.length < 7) return { status: 'skipped', error: 'no_phone' }
  try {
    const inst = await pickInstance(p.db, p.ownerId, p.instanceId)
    if (!inst) return { status: 'skipped', error: 'no_instance' }
    if (resolveProvider(inst) === 'wa_web') {
      const r = await smartSendWAWeb({ userId: p.ownerId, instanceId: inst.id, to, text: p.text, source: 'notification' })
      return r.error ? { status: 'failed', error: String(r.error).slice(0, 200) } : { status: 'sent' }
    }
    const tpl = p.template?.name ? p.template : null
    const r = await smartSend({
      userId: p.ownerId, instanceId: inst.id, phoneNumberId: String(inst.phone_number_id || ''), accessToken: String(inst.access_token || ''),
      to, text: p.text, source: 'notification',
      ...(tpl ? {
        templateNameOverride: tpl.name as string,
        templateLanguage: tpl.lang || 'en',
        templateComponents: [{ type: 'body', parameters: tpl.params.map(text => ({ type: 'text', text })) }],
      } : {}),
    })
    if (!tpl && r.error === 'outside_window') return { status: 'skipped', error: 'no_template' }
    if (r.error) return { status: 'failed', error: String(r.error).slice(0, 200) }
    if (!tpl && r.method === 'template') return { status: 'skipped', error: 'no_template' }
    return { status: 'sent' }
  } catch (e) {
    return { status: 'failed', error: ((e as Error)?.message || 'send failed').slice(0, 200) }
  }
}

export async function sendBell(p: { personId: string; code: NotificationCode; params: Record<string, string | number>; title: string; body: string; link: string }): Promise<ChannelResult> {
  try {
    await insertCodedNotification({ userId: p.personId, type: 'info', code: p.code, params: p.params, title: p.title, body: p.body, link: p.link })
    return { status: 'sent' }
  } catch (e) { return { status: 'failed', error: (e as Error).message?.slice(0, 200) } }
}

export async function sendPush(p: { ownerId: string; personId: string; kind: 'morning_brief' | 'weekly_report'; vars: Record<string, string | number> }): Promise<ChannelResult> {
  try {
    const { devices, sent } = await sendMobilePush(p.ownerId, p.kind, p.vars, { screen: p.kind }, { onlyUserId: p.personId })
    return sent ? { status: 'sent' } : devices ? { status: 'failed', error: 'push_failed' } : { status: 'skipped', error: 'no_device' }
  } catch (e) { return { status: 'failed', error: (e as Error).message?.slice(0, 200) } }
}

export async function sendMail(p: { to: string | null; subject: string; html: string; text: string }): Promise<ChannelResult> {
  if (!p.to) return { status: 'skipped', error: 'no_email' }
  const ok = await sendEmail({ to: p.to, subject: p.subject, html: p.html, text: p.text }).catch(() => false)
  return ok ? { status: 'sent' } : { status: 'failed', error: 'email_failed' }
}

/** Delivery log row (unique per person / kind / period / channel). */
export async function logDelivery(db: DB, row: { user_id: string; member_id: string; kind: 'weekly' | 'brief'; period_key: string; channel: Channel; status: string; error?: string | null; summary?: unknown }) {
  try {
    await db.from('report_deliveries').upsert({ ...row, error: row.error || null, summary: row.summary || {} }, { onConflict: 'user_id,member_id,kind,period_key,channel' })
  } catch { /* log only */ }
}

export const db0 = () => supabaseAdmin()
