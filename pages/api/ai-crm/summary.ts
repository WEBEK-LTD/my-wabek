import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid, ownContact } from '@/lib/ai-crm/server'
import { summarizeContact } from '@/lib/ai-crm/summary'
import { messageFilter, recordAccess, recordVisible, threadRowsInScope } from '@/lib/governance/scope'

/**
 * GET  /api/ai-crm/summary?contact_id= — latest summaries of a contact (newest first, 5)
 * POST /api/ai-crm/summary { contact_id, instance_id?, lang? } — summarise now (on demand; Starter+)
 * Readable from the inbox or the CRM profile.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, ['crm', 'inbox', 'contacts'], req.method === 'POST' ? { feature: 'summary' } : {})
  if (!ctx) return
  const b = (req.method === 'POST' ? req.body || {} : req.query) as Record<string, unknown>
  if (!isUuid(b.contact_id)) return res.status(400).json({ error: 'contact_id is required', code: 'invalid_fields' })
  try {
    const access = await recordAccess(ctx.user)
    if (!(await ownContact(ctx.db, ctx.ownerId, b.contact_id, 'id')) || !(await recordVisible(access, 'contact', b.contact_id))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (req.method === 'POST') {
      const lang = typeof b.lang === 'string' && /^[a-z]{2}$/.test(b.lang) ? b.lang : null
      const s = await summarizeContact({ ownerId: ctx.ownerId, contactId: b.contact_id, instanceId: isUuid(b.instance_id) ? b.instance_id : null, trigger: 'manual', actorId: ctx.actorId, uiLang: lang, access: ctx.access, threads: await messageFilter(access, b.contact_id) })
      return res.status(201).json({ summary: s })
    }
    const rows = check(await ctx.db.from('ai_summaries').select('*').eq('user_id', ctx.ownerId).eq('contact_id', b.contact_id).order('created_at', { ascending: false }).limit(5)) || []
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ summaries: await threadRowsInScope(access, rows) })
  } catch (e) {
    return sendError(res, e)
  }
}
