// Words with two meanings. "إلغاء", "إيقاف" and "توقف" are opt-out words
// (lib/opt-out-keywords), but also what people write when the shop has just
// asked them something: a COD order to confirm, an appointment, the reminder of
// a recurring order. Both webhooks call this right before the opt-out words, so
// the answer goes to the question and the person stays subscribed. Without such
// a question, and for STOP / UNSUBSCRIBE always, the opt-out words apply.
import { supabaseAdmin } from '@/lib/supabase'
import { isArabicText, matchOptKeyword } from '@/lib/opt-out-keywords'
import { handleCodInbound } from '@/lib/crm-qw/cod'
import { parseCodReply } from '@/lib/crm-qw/cod-reply'
import { parseCodPayload } from '@/lib/crm-qw/logic'
import { handleSchedulingReply } from '@/lib/appointments/wa-inbound'
import { cleanPhone, keywordOf } from '@/lib/appointments/core'
import { pauseRemindedSubscription } from '@/lib/commerce/chat'

export async function answerOpenQuestion(p: {
  instance: Record<string, any>; from: string; text: string | null | undefined; buttonPayload?: string | null
  contactId: string | null; contactName?: string | null
}): Promise<boolean> {
  const { instance, from, contactId } = p
  const userId = String(instance.user_id)
  const text = p.text || ''
  const tapped = !!parseCodPayload(p.buttonPayload)
  if (!tapped && !(matchOptKeyword(text) === 'opt_out' && isArabicText(text))) return false
  try {
    if ((tapped || parseCodReply(text)) && await handleCodInbound({ userId, from, text, buttonPayload: p.buttonPayload, buttonText: text, contactId, instanceId: String(instance.id) })) return true
    if (tapped) return false
    if (keywordOf(text) === 'cancel' && await appointmentWaits(userId, from) && await handleSchedulingReply({ instance, from, text, contactId, contactName: p.contactName })) return true
    return await pauseRemindedSubscription({ userId, instanceId: String(instance.id), from, contactId })
  } catch (e) {
    // The steps above only throw once they have found the question: it was the answer.
    console.error('[wa-inbound] answer not carried out:', (e as Error)?.message)
    return true
  }
}

/** A confirmation or reminder of an appointment is waiting for an answer (not the booking menu: there the word is no choice). */
async function appointmentWaits(userId: string, from: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('appointment_wa_sessions').select('kind, expires_at').eq('user_id', userId).eq('phone', cleanPhone(from)).maybeSingle()
  return !!data && ['confirm', 'reminder', 'which'].includes(data.kind) && Date.parse(data.expires_at) > Date.now()
}
