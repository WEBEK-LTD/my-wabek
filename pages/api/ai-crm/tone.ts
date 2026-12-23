import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError } from '@/lib/ai-crm/server'
import { buildToneProfile, deleteToneProfile } from '@/lib/ai-crm/tone'
import { isMissingDbObject } from '@/lib/db-compat'
import { getAllowedInstances } from '@/lib/inbox-access'

/**
 * GET    /api/ai-crm/tone — the learnt style profile (+ a few redacted examples; none for members limited to some numbers)
 * POST   /api/ai-crm/tone — (re)build it from the team's past replies (opt-in must be on)
 * DELETE /api/ai-crm/tone — forget it (profile and examples are deleted)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'DELETE'].includes(String(req.method))) { res.setHeader('Allow', 'GET, POST, DELETE'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'ai_agent', req.method === 'POST' ? { feature: 'tone' } : {})
  if (!ctx) return
  try {
    if (req.method === 'POST') await buildToneProfile(ctx.ownerId)
    if (req.method === 'DELETE') { await deleteToneProfile(ctx.ownerId); return res.status(200).json({ ok: true }) }
    const [allowed, { data: profile, error }, { data: examples }] = await Promise.all([
      getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId),
      ctx.db.from('ai_tone_profiles').select('*').eq('user_id', ctx.ownerId).maybeSingle(),
      ctx.db.from('ai_tone_examples').select('id, text, context').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(5),
    ])
    if (error && isMissingDbObject(error)) return res.status(503).json({ error: 'AI features are not set up on this server yet', code: 'not_migrated' })
    if (error) throw error
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ profile: profile || null, examples: allowed ? [] : examples || [] })
  } catch (e) {
    return sendError(res, e)
  }
}
