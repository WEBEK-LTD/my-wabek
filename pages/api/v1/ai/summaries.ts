import type { NextApiRequest, NextApiResponse } from 'next'
import { findContact, v1AiAuth } from '@/lib/ai-crm/api-v1'
import { summarizeContact } from '@/lib/ai-crm/summary'
import { sendError } from '@/lib/ai-crm/server'
import { apiRecordAccess, messageFilter, threadRowsInScope } from '@/lib/governance/scope'

/**
 * GET  /api/v1/ai/summaries?contact_id= | ?phone=   — latest conversation summaries (max 5)
 * POST /api/v1/ai/summaries { contact_id | phone, lang? } — summarise the conversation now (uses the monthly quota)
 */
const out = (s: Record<string, unknown>) => ({
  id: s.id, contact_id: s.contact_id, summary: s.summary, next_step: s.next_step, key_points: s.key_points,
  trigger: s.trigger, message_count: s.message_count, language: s.language, created_at: s.created_at,
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await v1AiAuth(req, res, '/api/v1/ai/summaries', 'summary')
  if (!ctx) return
  try {
    const q = (req.method === 'POST' ? req.body || {} : req.query) as Record<string, unknown>
    const contact = await findContact(ctx, q)
    if (!contact) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const access = await apiRecordAccess(ctx.auth)
    if (req.method === 'POST') {
      // The summary covers the contact's chats on every number.
      if (ctx.instances) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
      const lang = typeof q.lang === 'string' && /^[a-z]{2}$/.test(q.lang) ? q.lang : null
      const s = await summarizeContact({ ownerId: ctx.userId, contactId: contact.id, trigger: 'api', uiLang: lang, access: ctx.access, threads: await messageFilter(access, contact.id) })
      return res.status(201).json({ summary: out(s as unknown as Record<string, unknown>) })
    }
    const list = ctx.db.from('ai_summaries').select('*').eq('user_id', ctx.userId).eq('contact_id', contact.id).order('created_at', { ascending: false }).limit(5)
    const { data, error } = await (ctx.instances ? list.in('instance_id', ctx.instances) : list)
    if (error) throw error
    return res.status(200).json({ summaries: (await threadRowsInScope(access, data || [])).map(out) })
  } catch (e) {
    return sendError(res, e)
  }
}
