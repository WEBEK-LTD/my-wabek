import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, check, isUuid } from '@/lib/journeys/server'
import { getJourney, saveDraft } from '@/lib/journeys/store'
import { validateGraph, sanitizeGraph } from '@/lib/journeys/graph'
import { availableAdapters } from '@/lib/journeys/adapters'
import { templatesWork } from '@/lib/journeys/effects'

/**
 * GET    /api/journeys/:id   journey + draft + versions + draft validation
 * PUT    /api/journeys/:id   { name?, description?, graph?, settings? } (saves the draft)
 * DELETE /api/journeys/:id   deletes a journey that never ran; archive the others
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method !== 'GET'
  const ctx = await requireJourneys(req, res, 'journeys', { write })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  try {
    if (req.method === 'GET' || req.method === 'PUT') {
      const j = req.method === 'PUT' ? await saveDraft(ctx.db, ctx.userId, id, (req.body || {}) as Record<string, unknown>) : await getJourney(ctx.db, ctx.userId, id)
      const [versions, templates] = await Promise.all([
        ctx.db.from('journey_versions').select('version, note, published_at, published_by, trigger_type').eq('journey_id', id).order('version', { ascending: false }).limit(50).then(check),
        templatesWork(ctx.db, ctx.userId),
      ])
      const graph = sanitizeGraph(j.draft_graph) || { nodes: [], edges: [] }
      return res.status(200).json({ journey: j, versions, check: validateGraph(graph, { availableAdapters: availableAdapters(), templates }), adapters: Array.from(availableAdapters()), templates })
    }
    if (req.method === 'DELETE') {
      const j = await getJourney(ctx.db, ctx.userId, id)
      if (Number(j.enrolled_total) > 0) return res.status(409).json({ error: 'This journey has enrolments; archive it instead', code: 'has_enrolments' })
      check(await ctx.db.from('journeys').delete().eq('id', id).eq('user_id', ctx.userId))
      return res.status(200).json({ ok: true })
    }
    res.setHeader('Allow', 'GET, PUT, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
