// Inbound hook of the CRM AI features — server only. Called once per stored
// inbound message by the Cloud API webhook and the WhatsApp Web events.
// It NEVER replies and never stops the other flows: it only queues
//   * a transcription for voice notes / audio (#88)
//   * a debounced conversation analysis (#86 #87) — 90 s after the customer's
//     last message, so a burst of messages is analysed once
// Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { accessFromPlan, featureOn, loadSettings } from './server'
import { enqueueJob } from './jobs'

export async function aiInboundObserve(p: {
  ownerId: string; contactId: string | null; messageId: string | null | undefined; type: string; mediaUrl?: string | null
}): Promise<void> {
  try {
    if (!p.contactId || !p.messageId) return
    const db = supabaseAdmin()
    const [plan, settings] = await Promise.all([getUserPlanOrThrow(p.ownerId), loadSettings(db, p.ownerId)])
    if (!settings.enabled) return
    const access = accessFromPlan(plan)
    if ((p.type === 'audio' || p.type === 'ptt') && p.mediaUrl && featureOn(access, settings, 'transcription')) {
      await enqueueJob(db, { userId: p.ownerId, kind: 'transcribe', dedupeKey: `tr:${p.messageId}`, payload: { message_id: p.messageId } })
    }
    if (featureOn(access, settings, 'sentiment') || featureOn(access, settings, 'extraction')) {
      await enqueueJob(db, { userId: p.ownerId, kind: 'analyze', dedupeKey: `an:${p.contactId}`, payload: { contact_id: p.contactId }, runAt: new Date(Date.now() + 90_000) })
    }
  } catch (e) {
    console.error('[ai-crm] inbound hook:', (e as Error)?.message)
  }
}
