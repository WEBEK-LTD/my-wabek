// Sends an AI-written text on the conversation's own number (server only).
// Same guarded paths as the existing AI auto-reply (plan limits, opt-out,
// 24-hour window); the message is stored with meta.source = 'ai_assistant'
// so the inbox shows the AI badge.
import { smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { isWAWebInstance } from '@/lib/bot-guard'
import { supabaseAdmin } from '@/lib/supabase'

export interface AiSendResult { ok: boolean; messageId: string | null; error?: string }

export async function loadInstance(userId: string, instanceId: string): Promise<Record<string, unknown> | null> {
  const { data } = await supabaseAdmin().from('whatsapp_instances').select('*').eq('id', instanceId).eq('user_id', userId).maybeSingle()
  return (data as Record<string, unknown> | null) || null
}

export async function sendAiText(p: { userId: string; instance: Record<string, unknown>; to: string; text: string; contactId: string | null; sentBy?: string }): Promise<AiSendResult> {
  try {
    if (isWAWebInstance(p.instance)) {
      const r = await smartSendWAWeb({ userId: p.userId, instanceId: String(p.instance.id), to: p.to, text: p.text, contactId: p.contactId, source: 'ai_assistant', sentBy: p.sentBy })
      return { ok: !(r.error && !r.messageId), messageId: r.messageId || null, error: r.error || undefined }
    }
    const r = await smartSend({
      userId: p.userId, instanceId: String(p.instance.id), phoneNumberId: p.instance.phone_number_id as string, accessToken: p.instance.access_token as string,
      to: p.to, text: p.text, contactId: p.contactId, templateKey: 'AI_FOLLOWUP', templateLanguage: 'en', source: 'ai_assistant', sentBy: p.sentBy,
    })
    return { ok: !(r.error && !r.messageId), messageId: r.messageId || null, error: r.error || undefined }
  } catch (e) {
    return { ok: false, messageId: null, error: (e as Error)?.message || 'send_failed' }
  }
}
