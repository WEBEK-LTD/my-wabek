// Inbound WhatsApp hook for the CRM support features, called by both the
// Cloud API webhook and the WhatsApp Web events route before the bots run.
//  - media received in chat is linked to the contact's file library (#79);
//  - an answer to an open CSAT / NPS survey is recorded (#72) and the bots
//    stay quiet for that message (returns true).
import { recordChatMedia } from './files'
import { handleSurveyReply } from './surveys'

export async function crmInbound(p: {
  ownerId: string
  from: string
  text?: string | null
  replyId?: string | null
  contactId: string | null
  messageId?: string | null
  mediaUrl?: string | null
  mediaMimeType?: string | null
  mediaFilename?: string | null
}): Promise<boolean> {
  try {
    if (p.mediaUrl && p.contactId && p.messageId) {
      await recordChatMedia({ ownerId: p.ownerId, contactId: p.contactId, messageId: p.messageId, url: p.mediaUrl, mimeType: p.mediaMimeType || null, filename: p.mediaFilename || null })
    }
    if (p.text || p.replyId) return await handleSurveyReply({ ownerId: p.ownerId, from: p.from, text: p.text, replyId: p.replyId })
  } catch (e) {
    console.error('[crm] inbound hook failed:', e instanceof Error ? e.message : e)
  }
  return false
}
