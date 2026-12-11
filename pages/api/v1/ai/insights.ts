import type { NextApiRequest, NextApiResponse } from 'next'
import { findContact, v1AiAuth } from '@/lib/ai-crm/api-v1'
import { sendError } from '@/lib/ai-crm/server'

/**
 * GET /api/v1/ai/insights?contact_id= | ?phone= — latest sentiment and buying intent of the contact's
 * conversation, plus pending field suggestions (values the AI found in the chat).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await v1AiAuth(req, res, '/api/v1/ai/insights', 'sentiment')
  if (!ctx) return
  try {
    const contact = await findContact(ctx.db, ctx.userId, req.query)
    if (!contact) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const [{ data: ins }, { data: sug }] = await Promise.all([
      ctx.db.from('ai_conversation_insights').select('sentiment, sentiment_score, intent, intent_score, reasons, language, analyzed_at').eq('user_id', ctx.userId).eq('contact_id', contact.id).maybeSingle(),
      ctx.db.from('ai_field_suggestions').select('id, field_key, field_label, value, confidence, created_at').eq('user_id', ctx.userId).eq('contact_id', contact.id).eq('status', 'pending'),
    ])
    return res.status(200).json({ contact_id: contact.id, insight: ins || null, field_suggestions: sug || [] })
  } catch (e) {
    return sendError(res, e)
  }
}
