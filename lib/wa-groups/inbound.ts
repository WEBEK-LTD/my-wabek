// Group messages from WhatsApp Web numbers → the separate group inbox (#109).
//
// Called from pages/api/whatsapp/wa-web-events.ts for every '…@g.us' sender:
// such a message never reaches contacts, the shared inbox or the bots. It is
// ignored when the account's plan has no allow_wa_groups, the group's inbox is
// turned off or migration 252 has not run. Throws when the database does not
// answer: the caller then asks for the message again.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { parseDataUrl, uploadMediaBuffer } from '@/lib/media-storage'
import { callWAServer } from '@/lib/wa-web'
import { getChPlan } from '@/lib/channels/plan'
import { cleanServerGroups, isGroupJid, parseGroupInbound, preview } from './core'

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))]).catch(() => null)

export async function handleWaGroupInbound(instanceId: string, data: Record<string, unknown> | null | undefined): Promise<void> {
  if (!data || !isGroupJid(data.from)) return
  const msg = parseGroupInbound(data)
  if (!msg) return
  const db = supabaseAdmin()
  const { data: inst, error: instErr } = await db.from('whatsapp_instances').select('id, user_id').eq('id', instanceId).maybeSingle()
  if (instErr) throw instErr
  if (!inst?.user_id) return
  const ownerId = inst.user_id as string
  if (!(await getChPlan(ownerId)).features.allow_wa_groups) return

  const found = await db.from('wa_groups').select('id, inbox_enabled, unread, subject, last_message_at')
    .eq('instance_id', instanceId).eq('jid', msg.groupJid).maybeSingle()
  if (found.error) {
    if (isMissingDbObject(found.error)) return
    throw found.error
  }
  type G = { id: string; inbox_enabled: boolean; unread: number; subject: string | null; last_message_at: string | null }
  let group = found.data as G | null
  if (!group) {
    // First message of a group we have not synced yet: best-effort subject (3 s at most).
    const meta = await withTimeout(callWAServer(`/instance/${instanceId}/groups/${encodeURIComponent(msg.groupJid)}`), 3000) as { group?: unknown } | null
    const g = meta?.group ? cleanServerGroups({ groups: [meta.group] })[0] : undefined
    const ins = await db.from('wa_groups').upsert({
      user_id: ownerId, instance_id: instanceId, jid: msg.groupJid, subject: g?.subject || null, description: g?.description || null,
      size: g?.size || 0, is_admin: g?.isAdmin || false, announce: g?.announce || false, synced_at: g ? new Date().toISOString() : null,
    }, { onConflict: 'instance_id,jid' }).select('id, inbox_enabled, unread, subject, last_message_at').single()
    if (ins.error) throw ins.error
    group = ins.data as unknown as G
  }
  if (!group.inbox_enabled) return

  let mediaUrl: string | null = null
  if (msg.mediaUrl) {
    const parsed = parseDataUrl(msg.mediaUrl)
    if (parsed) mediaUrl = (await uploadMediaBuffer(parsed.buffer, { userId: ownerId, mimeType: parsed.mimeType, filename: msg.filename || undefined }))?.url || null
    else if (/^https:\/\//i.test(msg.mediaUrl)) mediaUrl = msg.mediaUrl
  }

  const { error: insErr } = await db.from('wa_group_messages').insert({
    user_id: ownerId, group_id: group.id, instance_id: instanceId, wa_message_id: msg.messageId, direction: 'inbound',
    sender_jid: msg.senderJid, sender_phone: msg.senderPhone, sender_name: msg.senderName, type: msg.type,
    content: msg.text, media_url: mediaUrl, media_mime_type: msg.mimeType, media_filename: msg.filename, status: 'delivered', created_at: msg.at,
  })
  if (insErr) {
    if (insErr.code === '23505') return // redelivery
    throw insErr
  }
  // A message that arrived late does not replace a newer one in the list.
  const newest = !group.last_message_at || Date.parse(msg.at) >= Date.parse(group.last_message_at)
  await db.from('wa_groups').update({
    unread: (group.unread || 0) + 1, updated_at: new Date().toISOString(),
    ...(newest ? {
      last_message_at: msg.at,
      last_message_preview: preview(msg.text, msg.type, msg.senderName || (msg.senderPhone ? `+${msg.senderPhone}` : null)),
    } : {}),
  }).eq('id', group.id)
}

/** The sender changed an earlier message of the group. */
export async function editWaGroupMessage(instanceId: string, data: Record<string, unknown>): Promise<void> {
  const senders = [data.participantPn, data.participant].filter((v): v is string => typeof v === 'string' && !!v)
  if (!senders.length) return
  const { error } = await supabaseAdmin().from('wa_group_messages').update({ content: String(data.text).slice(0, 4096) })
    .eq('instance_id', instanceId).eq('wa_message_id', String(data.messageId)).eq('direction', 'inbound').in('sender_jid', senders)
  if (error && !isMissingDbObject(error)) throw error
}
