// No-reply alerts (#31). Server-only.
//
// A customer message on a conversation starts (or keeps) a "waiting" watch.
// When nobody has answered after X minutes (business minutes when set), the
// assignee — or the account owner when unassigned — is alerted; after a
// further Y minutes it is escalated to the manager. Someone who cannot open that
// conversation is skipped: the owner gets the alert. A person's reply (inbox,
// support desk, API, app — not bots, campaigns or sequences) ends the watch, and
// so does an automatic step that dealt with the very message the customer waits
// for (endWatchOf: opt-out, survey, COD answer, matched receipt, shop keyword).
// Resolving the conversation ends it too (database trigger, migration 555).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { perAccount } from '@/lib/take-turns'
import { isExtraChannel } from '@/lib/channels/types'
import { isHumanReply, noReplyDueTimes } from './logic'
import { loadSettingsSafe, personName, type AutomationSettings, type DB } from './server'
import type { AutomationPlan } from './plan-fields'
import { clip, notifyPerson } from './notify'
import { contactLabel } from '@/lib/channels/phone-display'
import { mayOpenConversation } from '@/lib/team-recipients'

const CHANNEL_NAMES = {
  whatsapp: { en: 'WhatsApp', ar: 'واتساب', fr: 'WhatsApp', tr: 'WhatsApp' },
  instagram: { en: 'Instagram', ar: 'إنستغرام', fr: 'Instagram', tr: 'Instagram' },
  messenger: { en: 'Messenger', ar: 'ماسنجر', fr: 'Messenger', tr: 'Messenger' },
  telegram: { en: 'Telegram', ar: 'تيليجرام', fr: 'Telegram', tr: 'Telegram' },
  sms: { en: 'SMS', ar: 'رسائل SMS', fr: 'SMS', tr: 'SMS' },
  email: { en: 'email', ar: 'البريد الإلكتروني', fr: 'e-mail', tr: 'e-posta' },
}
const channelName = (channel: string | null) => CHANNEL_NAMES[isExtraChannel(channel) ? channel : 'whatsapp']

async function humanReplySince(db: DB, ownerId: string, contactId: string, since: string, instanceId: string | null): Promise<boolean> {
  let q = db.from('messages').select('meta').eq('user_id', ownerId).eq('contact_id', contactId).eq('direction', 'outbound').gt('created_at', since)
  if (instanceId) q = q.eq('instance_id', instanceId)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(25)
  if (error) throw error
  return (data || []).some(m => isHumanReply(m.meta as Record<string, unknown> | null))
}

/** Inbound customer message: start waiting, or restart when we answered since. Never throws. */
export async function watchInbound(p: {
  db: DB; ownerId: string; plan: AutomationPlan; settings: AutomationSettings
  conversationId: string; contactId: string; instanceId: string | null; messageId?: string | null
}): Promise<void> {
  const { db, ownerId, settings } = p
  if (!p.plan.allow_noreply_alerts || !settings.noreply_enabled) return
  try {
    const now = new Date()
    const due = noReplyDueTimes(now, settings)
    const fresh = {
      conversation_id: p.conversationId, user_id: ownerId, contact_id: p.contactId, instance_id: p.instanceId,
      waiting_since: now.toISOString(), alert_due_at: due.alertAt.toISOString(), alerted_at: null, alerted_to: null,
      escalate_due_at: due.escalateAt ? due.escalateAt.toISOString() : null, escalated_at: null, escalated_to: null, updated_at: now.toISOString(),
      message_id: p.messageId || null,
    }
    const { data: existing, error } = await db.from('crm_noreply_watch').select('waiting_since').eq('conversation_id', p.conversationId).maybeSingle()
    if (error) throw error
    if (!existing) {
      const { error: insErr } = await db.from('crm_noreply_watch').insert(fresh)
      if (insErr && (insErr as { code?: string }).code !== '23505') throw insErr
      return
    }
    // Still waiting since an earlier message — unless someone answered in between.
    if (await humanReplySince(db, ownerId, p.contactId, existing.waiting_since as string, p.instanceId)) {
      await db.from('crm_noreply_watch').update(fresh).eq('conversation_id', p.conversationId)
    }
  } catch (e) {
    if (isMissingDbObject(e)) warnMissingOnce('crm_noreply_watch (migration 191)', e)
    else console.error('[crm-automation] no-reply watch failed:', (e as Error).message)
  }
}

/** An automatic step answered this customer message: nobody waits for it any more. An older open question stays. Never throws. */
export async function endWatchOf(messageId: string | null | undefined): Promise<void> {
  if (!messageId) return
  try {
    const { error } = await supabaseAdmin().from('crm_noreply_watch').delete().eq('message_id', messageId)
    if (error) throw error
  } catch (e) {
    if (isMissingDbObject(e)) warnMissingOnce('crm_noreply_watch.message_id (migration 555)', e)
    else console.error('[crm-automation] ending the no-reply watch failed:', (e as Error).message)
  }
}

interface WatchRow {
  conversation_id: string; user_id: string; contact_id: string | null; instance_id: string | null
  waiting_since: string; alert_due_at: string; alerted_at: string | null; alerted_to: string | null
  escalate_due_at: string | null; escalated_at: string | null
}

/** Runner pass: due alerts, then due escalations. */
export async function runNoReplyAlerts(db: DB, planOf: (ownerId: string) => Promise<AutomationPlan>, until: number): Promise<{ alerts: number; escalations: number; cleared: number }> {
  const out = { alerts: 0, escalations: 0, cleared: 0 }
  const nowIso = new Date().toISOString()
  const settingsBy = new Map<string, AutomationSettings>()
  const settingsOf = async (id: string) => {
    if (!settingsBy.has(id)) settingsBy.set(id, await loadSettingsSafe(db, id))
    return settingsBy.get(id)!
  }

  const handle = async (kind: 'alert' | 'escalate', w: WatchRow) => {
    const plan = await planOf(w.user_id)
    const settings = await settingsOf(w.user_id)
    const drop = async () => { await db.from('crm_noreply_watch').delete().eq('conversation_id', w.conversation_id); out.cleared++ }
    if (!plan.allow_noreply_alerts || !settings.noreply_enabled || !w.contact_id) return drop()
    const { data: conv, error } = await db.from('conversation_assignments').select('id, assigned_to, status, contact_id, channel').eq('id', w.conversation_id).maybeSingle()
    if (error) throw error
    if (!conv || conv.status === 'resolved' || conv.status === 'spam') return drop()
    if (await humanReplySince(db, w.user_id, w.contact_id, w.waiting_since, w.instance_id)) return drop()

    const { data: contact } = await db.from('contacts').select('name, phone').eq('id', w.contact_id).maybeSingle()
    const label = contactLabel(contact as { name?: string | null; phone?: string | null } | null)
    const alertTo = async (id: string | null) => (id && await mayOpenConversation(w.user_id, id, w.instance_id) ? id : w.user_id)
    const minutes = Math.max(1, Math.round((Date.now() - Date.parse(w.waiting_since)) / 60_000))
    const link = `/dashboard/chat?contact=${w.contact_id}`

    if (kind === 'alert') {
      const to = await alertTo(conv.assigned_to)
      // Claim first so overlapping runs alert once.
      const { data: claimed } = await db.from('crm_noreply_watch').update({ alerted_at: new Date().toISOString(), alerted_to: to, updated_at: new Date().toISOString() })
        .eq('conversation_id', w.conversation_id).is('alerted_at', null).select('conversation_id')
      if (!claimed?.length) return
      await notifyPerson({
        ownerId: w.user_id, to, channels: ['in_app', 'push'], type: 'warning', code: 'crm_no_reply',
        params: { contact: clip(label, 80), minutes }, title: `${label} is waiting for a reply`, body: `No answer for ${minutes} min.`, link,
        push: { kind: 'no_reply', vars: { contact: clip(label, 80), minutes }, extra: { contact_id: w.contact_id } },
      })
      out.alerts++
      return
    }
    const assignee = (conv.assigned_to as string | null) || null
    const to = await alertTo(settings.escalate_to === assignee ? null : settings.escalate_to)
    const { data: claimed } = await db.from('crm_noreply_watch').update({ escalated_at: new Date().toISOString(), escalated_to: to, updated_at: new Date().toISOString() })
      .eq('conversation_id', w.conversation_id).is('escalated_at', null).select('conversation_id')
    if (!claimed?.length) return
    const assigneeName = (assignee ? await personName(db, assignee) : '') || '—'
    const on = channelName(conv.channel as string | null)
    await notifyPerson({
      ownerId: w.user_id, to, channels: ['in_app', 'push', 'email'], type: 'warning', code: 'crm_no_reply_escalated',
      params: { contact: clip(label, 80), minutes, assignee: assigneeName },
      title: `Escalated: ${label} still has no reply`, body: `Waiting ${minutes} min. Assigned to ${assigneeName}.`, link,
      push: { kind: 'no_reply', vars: { contact: clip(label, 80), minutes }, extra: { contact_id: w.contact_id } },
      email: {
        title: { en: `Escalated: ${label} still has no reply`, ar: `تصعيد: ${label} ما زال بلا رد`, fr: `Escalade : ${label} n’a toujours pas de réponse`, tr: `Üst kademeye iletildi: ${label} hâlâ yanıt bekliyor` },
        message: {
          en: `${label} has been waiting ${minutes} minutes for an answer (${on.en}). Assigned to: ${assigneeName}.`,
          ar: `ينتظر ${label} الرد منذ ${minutes} دقيقة (${on.ar}). المسؤول: ${assigneeName}.`,
          fr: `${label} attend une réponse depuis ${minutes} minutes (${on.fr}). Attribué à : ${assigneeName}.`,
          tr: `${label}, ${minutes} dakikadır yanıt bekliyor (${on.tr}). Atanan: ${assigneeName}.`,
        },
      },
    })
    out.escalations++
  }

  // A row that is alerted, escalated or dropped leaves the queue; one that failed waits for the next run.
  const failed = new Set<string>()
  for (const kind of ['alert', 'escalate'] as const) {
    while (Date.now() < until) {
      const due = db.from('crm_noreply_watch').select('*')
      const { data, error } = await (kind === 'alert'
        ? due.is('alerted_at', null).lte('alert_due_at', nowIso).order('alert_due_at')
        : due.is('escalated_at', null).not('alerted_at', 'is', null).lte('escalate_due_at', nowIso).order('escalate_due_at')).limit(200)
      if (error) {
        if (isMissingDbObject(error)) { warnMissingOnce('crm_noreply_watch (migration 191)', error); return out }
        throw error
      }
      const rows = ((data || []) as WatchRow[]).filter(w => !failed.has(w.conversation_id))
      if (!rows.length) break
      await perAccount(rows, async mine => {
        for (const w of mine) {
          if (Date.now() > until) return
          // Handled once per pass, whatever comes of it.
          failed.add(w.conversation_id)
          try { await handle(kind, w); failed.delete(w.conversation_id) } catch (e) { console.error('[crm-automation] no-reply alert failed:', w.conversation_id, (e as Error).message) }
        }
      })
      if ((data || []).length < 200) break
    }
  }
  return out
}
