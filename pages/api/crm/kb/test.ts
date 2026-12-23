// POST /api/crm/kb/test { q } — how the bots would answer a question:
// ranked published articles, the one that would be sent without AI, and
// whether AI answers are on.
import type { NextApiRequest, NextApiResponse } from 'next'
import { dbFail, getHelpdeskSettings, requireCrm, str } from '@/lib/crm-support/server'
import { rankArticles, relevantPart } from '@/lib/crm-support/kb-search'
import { contextHits, strongHit, termCoverage } from '@/lib/crm-support/kb-answer'
import { loadPublishedArticles } from '@/lib/crm-support/kb'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const c = await requireCrm(req, res, 'allow_knowledge_base', { write: false })
  if (!c) return
  const q = str(req.body?.q, 1000)
  if (!q) return res.status(400).json({ error: 'Type a question', field: 'q' })
  const { docs, error } = await loadPublishedArticles(c.ownerId, { aiOnly: true })
  if (error) return dbFail(res, 'kb-test', error)
  const settings = await getHelpdeskSettings(c.ownerId)
  const hits = rankArticles(docs, q, { limit: 5 })
  const strong = strongHit(q, hits)
  const given = new Set(contextHits(docs, q).map(h => h.doc.id))
  return res.status(200).json({
    ai_enabled: settings.kb_ai_enabled,
    direct_answer_id: strong?.doc.id || null,
    hits: hits.map(h => ({
      id: h.doc.id, title: h.doc.title, snippet: h.snippet, score: h.score,
      coverage: Math.round(termCoverage(q, h.doc) * 100),
      used_by_ai: given.has(h.doc.id),
      /** Exactly what the AI reads of it. */
      ai_text: given.has(h.doc.id) ? relevantPart(h.doc.body, q) : null,
    })),
  })
}
