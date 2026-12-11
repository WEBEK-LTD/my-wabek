// Group messages from WhatsApp Web numbers → the separate group inbox (#109).
//
// Called from pages/api/whatsapp/wa-web-events.ts before anything else for a
// '…@g.us' sender. Returns true when the message was handled here (stored, or
// dropped because the group's inbox is turned off): it then never reaches
// contacts, the shared inbox or the bots. Returns false — the previous
// behaviour applies unchanged — when the account's plan has no
// allow_wa_groups or migration 252 has not run.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { parseDataUrl, uploadMediaBuffer } from '@/lib/media-storage'
import { callWAServer } from '@/lib/wa-web'
import { hasChFeature } from '@/lib/channels/plan'
import { cleanServerGroups, isGroupJid, parseGroupInbound, preview } from './core'

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))]).catch(() => null)

export async function handleWaGroupInbound(instanceId: string, data: Record<string, unknown> | null | undefined): Promise<boolean> {
  if (!data || !isGroupJid(data.from)) return false
  const msg = parseGroupInbound(data)
  if (!msg) return false
  try {
    const db = supabaseAdmin()
    const { data: inst } = await db.from('whatsapp_instances').select('id, user_id').eq('id', instanceId).maybeSingle()
    if (!inst?.user_id) return false
    const ownerId = inst.user_id as string
    if (!(await hasChFeature(ownerId, 'allow_wa_groups'))) return false

    const found = await db.from('wa_groups').select('id, inbox_enabled, unread, subject')
      .eq('instance_id', instanceId).eq('jid', msg.groupJid).maybeSingle()
    if (found.error) {
      if (isMissingDbObject(found.error)) return false
      throw found.error
    }
    type G = { id: string; inbox_enabled: boolean; unread: number; subject: string | null }
    let group = found.data as G | null
    if (!group) {
      // First message of a group we have not synced yet: best-effort subject (3 s at most).
      const meta = await withTimeout(callWAServer(`/instance/${instanceId}/groups/${encodeURIComponent(msg.groupJid)}`), 3000) as { group?: unknown } | null
      const g = meta?.group ? cleanServerGroups({ groups: [meta.group] })[0] : undefined
      const ins = await db.from('wa_groups').upsert({
        user_id: ownerId, instance_id: instanceId, jid: msg.groupJid, subject: g?.subject || null, description: g?.description || null,
        size: g?.size || 0, is_admin: g?.isAdmin || false, announce: g?.announce || false, synced_at: g ? new Date().toISOString() : null,
      }, { onConflict: 'instance_id,jid' }).select('id, inbox_enabled, unread, subject').single()
      if (ins.error) throw ins.error
      group = ins.data as unknown as G
    }
    if (!group) return false
    if (!group.inbox_enabled) return true // muted group: handled (not stored), never falls back to the shared inbox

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
      if (insErr.code === '23505') return true // redelivery
      throw insErr
    }
    await db.from('wa_groups').update({
      unread: (group.unread || 0) + 1, last_message_at: msg.at, updated_at: new Date().toISOString(),
      last_message_preview: preview(msg.text, msg.type, msg.senderName || (msg.senderPhone ? `+${msg.senderPhone}` : null)),
    }).eq('id', group.id)
    return true
  } catch (e) {
    // Never lose the message: on an unexpected error the previous handling applies.
    console.error('[wa-groups] inbound error:', (e as Error)?.message)
    return false
  }
}
