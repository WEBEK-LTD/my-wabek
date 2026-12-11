// GET /api/v1/kb/search?q=…&limit=5 — published articles ranked for a question
// (same retrieval the chatbot and the AI auto-reply use).
import type { NextApiRequest, NextApiResponse } from 'next'
import { v1KbAuth } from '@/lib/crm-support/kb-api'
import { getHelpdeskSettings, str } from '@/lib/crm-support/server'
import { rankArticles } from '@/lib/crm-support/kb-search'
import { loadPublishedArticles, publicArticleUrl } from '@/lib/crm-support/kb'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ownerId = await v1KbAuth(req, res)
  if (!ownerId) return
  const q = str(req.query.q, 1000)
  if (!q) return res.status(400).json({ error: 'q is required', code: 'invalid_parameter' })
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '5'), 10) || 5, 1), 20)
  const { docs, error } = await loadPublishedArticles(ownerId, { aiOnly: false })
  if (error) {
    if (isMissingDbObject(error)) return res.status(503).json({ error: 'Knowledge base is not available yet', code: 'not_migrated' })
    console.error('[v1/kb/search]', error.message)
    return res.status(500).json({ error: 'Search failed' })
  }
  const settings = await getHelpdeskSettings(ownerId)
  const hits = rankArticles(docs, q, { limit })
  return res.status(200).json({
    query: q,
    results: hits.map(h => ({
      id: h.doc.id, title: h.doc.title, slug: h.doc.slug, language: h.doc.language,
      score: h.score, snippet: h.snippet, public_url: publicArticleUrl(settings, h.doc),
    })),
  })
}
