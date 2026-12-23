// Bot replies to ONE inbound message (Cloud API webhook and WhatsApp Web
// events share this). Server-side only.
//
// Priority — at most one bot answers a message:
//   1. automation flows   (a sent / scheduled reply stops here)
//   2. chatbot flows      (a reply, a waiting conversation or the loop guard stops here)
//   3. AI assistant       (fallback; answers from the knowledge base with citations) — or the
//                         CRM AI sales agent when the number has one (lib/ai-crm/agent.ts, same step)
//   4. Knowledge base     (no AI: an article that clearly answers the question)
//
// The webhook answers within a fixed time budget (`deadline`): nothing here
// sleeps past it. Long "delay" steps and AI replies that do not fit are
// scheduled (lib/bot-jobs.ts) and run by the every-minute cron.
import { executeAutomationFlow } from './automation-engine'
import { processChatbotMessage } from './chatbot-engine'
import { loadInstanceAISettings, processAIReply } from './ai-engine'
import { createPlanCheck } from './bot-guard'
import { emitWebhookEvent } from './outgoing-webhooks'
import { kbAutoAnswer } from './crm-support/kb-reply'
import { handleSchedulingReply } from './appointments/wa-inbound'
import { isAccountSuspended } from './account-state'

export type BotResponder = 'automation' | 'chatbot' | 'ai' | 'kb' | 'appointments' | null

export async function runInboundBots(p: {
  instance: Record<string, any>
  from: string
  /** Stored content: the text, or a "[type]" placeholder for media. */
  message: string
  contactId: string | null
  contactName?: string | null
  /** ms epoch by which the request must have answered. */
  deadline: number
  /** Collects outgoing-webhook deliveries (awaited by the caller alongside the replies). */
  emit?: (...args: Parameters<typeof emitWebhookEvent>) => void
  /** Interactive list / button row id (Cloud API), when the message is such a reply. */
  replyId?: string | null
}): Promise<BotResponder> {
  const { instance, from, message, contactId, deadline } = p
  if (/@(g\.us|broadcast|newsletter)$/.test(from)) return null // a reply would go to everybody in there
  const userId = String(instance.user_id)
  const instanceId = String(instance.id)
  const planCheck = createPlanCheck()

  // Nobody answers for a suspended account (the message itself is stored by the caller).
  if (await isAccountSuspended(userId)) return null

  // 0. Scheduling replies (booking menu, confirm / reschedule / cancel, waitlist offers).
  if (await handleSchedulingReply({ instance, from, text: message, replyId: p.replyId, contactId, contactName: p.contactName })) return 'appointments'

  // Load this number's AI settings in parallel with the flows, so the
  // fallback does not pay for it after automation + chatbot declined.
  const aiSettings = loadInstanceAISettings(userId, instanceId)

  const automation = await executeAutomationFlow({
    userId, instanceId, from, message, contactId, deadline, planCheck, instance,
  })
  if (automation.replied) return 'automation'

  const chatbotHandled = await processChatbotMessage({
    userId, instanceId, instance, from, message,
    contactName: p.contactName || undefined, contactId, deadline, planCheck, emit: p.emit,
  })
  if (chatbotHandled) return 'chatbot'

  const settings = await aiSettings
  if (settings?.is_enabled) {
    const ai = await processAIReply({
      userId, instanceId, instance, from, message,
      contactName: p.contactName || undefined, contactId, deadline, planCheck, settings,
    })
    if (ai) return 'ai'
    // AI declined because the plan has no AI: the knowledge base may still answer.
    if (await planCheck(userId, 'allow_ai')) return null
  }

  // 4. Knowledge base (no AI): send an article that clearly answers the question.
  const kb = await kbAutoAnswer({ instance, from, message, contactId, deadline })
  return kb ? 'kb' : null
}
