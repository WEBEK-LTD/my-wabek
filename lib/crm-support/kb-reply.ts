// Knowledge base auto-answer when no other bot replied and the AI assistant
// is off (or not in the plan): one article that clearly answers the question
// is sent as-is (title, excerpt, public link). Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMediaPlaceholder } from '../bot-text'
import { botRepliesRateLimited, isWAWebInstance } from '../bot-guard'
import { smartSend, smartSendWAWeb } from '../wa-smart-send'
import { bumpArticles, kbDirectAnswer } from './kb'
import { DEFAULT_STAFF_WAIT, lastStaffReply, threadOf } from '../ai-crm/staff'

const SEND_RESERVE_MS = 1500

export async function kbAutoAnswer(p: {
  instance: Record<string, any>
  from: string
  message: string
  contactId: string | null
  deadline: number
}): Promise<boolean> {
  const { instance, from, message, contactId } = p
  const userId = String(instance.user_id)
  const instanceId = String(instance.id)
  try {
    if (!message?.trim() || isMediaPlaceholder(message)) return false
    if (p.deadline - Date.now() < SEND_RESERVE_MS) return false
    const answer = await kbDirectAnswer(userId, message)
    if (!answer) return false
    // A customer who asked for a human (or was taken over by an agent) gets no bot answers.
    if (contactId) {
      const { data: ct } = await supabaseAdmin().from('contacts').select('ai_opted_out').eq('id', contactId).eq('user_id', userId).maybeSingle()
      if (ct?.ai_opted_out) return false
      if (await lastStaffReply(supabaseAdmin(), threadOf(userId, contactId, instanceId, instance), new Date(Date.now() - DEFAULT_STAFF_WAIT * 60_000).toISOString())) return false
    }
    if (await botRepliesRateLimited(userId, instanceId, contactId, 'chatbot')) return false

    const r = isWAWebInstance(instance)
      ? await smartSendWAWeb({ userId, instanceId, to: from, text: answer.text, contactId, source: 'chatbot', extraMeta: { kb_article_id: answer.articleId } })
      : await smartSend({
        userId, instanceId, phoneNumberId: String(instance.phone_number_id || ''), accessToken: String(instance.access_token || ''),
        to: from, text: answer.text, contactId, source: 'chatbot',
      })
    if (r.error && !r.messageId) {
      console.log(`[kb] answer not sent: ${r.error}`)
      return false
    }
    await bumpArticles([answer.articleId], 'ai_uses')
    console.log(`[kb] answered from article ${answer.articleId}`)
    return true
  } catch (e) {
    console.error('[kb] auto-answer failed:', e instanceof Error ? e.message : e)
    return false
  }
}
