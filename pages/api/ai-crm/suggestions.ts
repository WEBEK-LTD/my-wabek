import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { decideSuggestion } from '@/lib/ai-crm/analysis'
import { getAllowedInstances } from '@/lib/inbox-access'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

/**
 * GET  /api/ai-crm/suggestions?contact_id= — values the AI found in the chat: pending ones and the 10 latest decided
 * POST /api/ai-crm/suggestions { id, accept: boolean, value? } — accept (optionally edited) or dismiss
 * Members limited to some numbers get no `evidence`: the quote may come from a chat on another number.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, ['crm', 'contacts', 'inbox'])
  if (!ctx) return
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const b = (req.body || {}) as { id?: unknown; accept?: unknown; value?: unknown }
      if (!isUuid(b.id) || typeof b.accept !== 'boolean') return res.status(400).json({ error: 'id and accept are required', code: 'invalid_fields' })
      const r = await decideSuggestion(ctx.db, ctx.ownerId, ctx.actorId, b.id, b.accept, typeof b.value === 'string' ? b.value : undefined, access)
      if (!r.ok) return res.status(r.code === 'not_found' ? 404 : r.code === 'invalid_value' ? 400 : 409).json({ error: r.code, code: r.code })
      return res.status(200).json({ ok: true })
    }
    if (!isUuid(req.query.contact_id)) return res.status(400).json({ error: 'contact_id is required', code: 'invalid_fields' })
    if (!(await recordVisible(access, 'contact', req.query.contact_id))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const [allowed, pending, recent] = await Promise.all([
      getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId),
      ctx.db.from('ai_field_suggestions').select('*').eq('user_id', ctx.ownerId).eq('contact_id', req.query.contact_id).eq('status', 'pending').order('created_at', { ascending: false }),
      ctx.db.from('ai_field_suggestions').select('*').eq('user_id', ctx.ownerId).eq('contact_id', req.query.contact_id).neq('status', 'pending').neq('status', 'superseded').order('created_at', { ascending: false }).limit(10),
    ])
    res.setHeader('Cache-Control', 'no-store')
    const out = (rows: Record<string, unknown>[] | null) => (rows || []).map(r => (allowed ? { ...r, evidence: null } : r))
    return res.status(200).json({ pending: out(check(pending)), recent: out(check(recent)) })
  } catch (e) {
    return sendError(res, e)
  }
}
