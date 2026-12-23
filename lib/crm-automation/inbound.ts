// CRM automation — inbound customer message observer (Cloud API webhook and
// WhatsApp Web events). It never replies to the customer and never stops the
// responder chain (opt-out → scheduling → CRM/support → quick wins → commerce
// → bots): it only
//   1. stops follow-up sequences that stop on a reply (#32),
//   2. routes / assigns an unassigned conversation and raises its priority (#30, #33),
//   3. starts the no-reply watch (#31).
// Cheap when nothing is configured: one settings read, one rules read. Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { automationPlanFor, loadSettingsSafe } from './server'
import { routeConversation } from './assignment'
import { watchInbound } from './noreply'
import { stopOnReply } from './sequences'

export async function crmAutomationInbound(p: {
  ownerId: string
  /** WhatsApp number of the conversation; null for the other channels (then channelAccountId). */
  instanceId: string | null
  /** Instagram / Messenger / Telegram / SMS / email conversation (lib/channels/bots.ts). */
  channelAccountId?: string | null
  contactId: string | null
  /** The stored message (messages.id): an automatic step that answers it ends the wait (endWatchOf). */
  messageId: string | null
  /** The message text (media: caption or empty). */
  text: string | null | undefined
  /** Cloud API: the first message came from a click-to-WhatsApp ad (msg.referral). */
  fromAd?: boolean
}): Promise<void> {
  if (!p.contactId) return
  try {
    const db = supabaseAdmin()
    await stopOnReply(db, p.ownerId, p.contactId)

    const settings = await loadSettingsSafe(db, p.ownerId)
    const { count: ruleCount, error: rErr } = await db.from('crm_routing_rules').select('id', { count: 'exact', head: true }).eq('user_id', p.ownerId).eq('is_active', true)
    if (rErr && !isMissingDbObject(rErr)) throw rErr
    const wantsRouting = (ruleCount || 0) > 0 || (settings.assign_enabled && settings.assign_conversations)
    if (!wantsRouting && !settings.noreply_enabled) return

    const plan = await automationPlanFor(p.ownerId)
    let convQ = db.from('conversation_assignments').select('id, assigned_to, priority, status').eq('owner_id', p.ownerId).eq('contact_id', p.contactId)
    convQ = p.channelAccountId ? convQ.eq('channel_account_id', p.channelAccountId) : p.instanceId ? convQ.eq('instance_id', p.instanceId) : convQ.is('instance_id', null)
    const { data: conv } = await convQ.order('updated_at', { ascending: false }).limit(1).maybeSingle()
    if (!conv || conv.status === 'spam') return

    if (wantsRouting) {
      const { data: contact } = await db.from('contacts').select('id, phone, name, tags, lifecycle_stage, source, variables').eq('id', p.contactId).eq('user_id', p.ownerId).maybeSingle()
      await routeConversation({
        db, ownerId: p.ownerId, plan, settings,
        conversation: { id: conv.id as string, instance_id: p.instanceId, assigned_to: (conv.assigned_to as string | null) || null, priority: (conv.priority as string | null) || null },
        contact: contact ? {
          id: contact.id as string, phone: contact.phone as string, name: (contact.name as string) || null, tags: (contact.tags as string[]) || [],
          lifecycle_stage: (contact.lifecycle_stage as string) || null, source: (contact.source as string) || null,
          variables: (contact.variables && typeof contact.variables === 'object' ? contact.variables : null) as Record<string, unknown> | null,
        } : null,
        text: String(p.text || ''), fromAd: !!p.fromAd,
      })
    }
    await watchInbound({ db, ownerId: p.ownerId, plan, settings, conversationId: conv.id as string, contactId: p.contactId, instanceId: p.instanceId, messageId: p.messageId })
  } catch (e) {
    console.error('[crm-automation] inbound hook failed:', (e as Error).message)
  }
}
