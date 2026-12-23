import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError } from '@/lib/extension/server'
import { recordVisible } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** POST /api/extension/notes { contact_id, body } — a note on the customer (crm: edit). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireExtension(req, res, 'crm', 'edit')
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  const body = typeof b.body === 'string' ? b.body.trim() : ''
  if (!body || body.length > 5000) return res.status(400).json({ error: 'Note text is required (max 5000 characters)', code: 'invalid_body' })
  if (!UUID_RE.test(String(b.contact_id || ''))) return res.status(400).json({ error: 'contact_id required' })
  try {
    const { data: c } = await ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).eq('id', b.contact_id).maybeSingle()
    if (!c || !(await recordVisible(ctx.access, 'contact', c.id))) return res.status(404).json({ error: 'Contact not found' })
    const { data, error } = await ctx.db.from('crm_notes').insert({ user_id: ctx.ownerId, contact_id: b.contact_id, author_id: ctx.actorId, body, mentions: [], pinned: false })
      .select('id, body, pinned, author_id, created_at').single()
    if (error) throw error
    return res.status(201).json({ note: data })
  } catch (e) {
    return sendError(res, e)
  }
}
