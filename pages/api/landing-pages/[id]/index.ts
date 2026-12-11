import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid, check } from '@/lib/journeys/server'
import { getPage, savePage, setPublished } from '@/lib/journeys/landing'

/**
 * GET    /api/landing-pages/:id
 * PUT    /api/landing-pages/:id   { title?, slug?, kind?, language?, blocks?, theme?, seo? } (draft)
 * POST   /api/landing-pages/:id   { action: 'publish' | 'unpublish' }
 * DELETE /api/landing-pages/:id
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireJourneys(req, res, 'landing', { write: req.method !== 'GET' })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Page not found', code: 'not_found' })
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') return res.status(200).json({ page: await getPage(db, userId, id) })
    if (req.method === 'PUT') return res.status(200).json({ page: await savePage(db, userId, id, (req.body || {}) as Record<string, unknown>) })
    if (req.method === 'POST') {
      const action = (req.body || {}).action
      if (action !== 'publish' && action !== 'unpublish') return res.status(400).json({ error: 'Unknown action', code: 'invalid_fields' })
      return res.status(200).json({ page: await setPublished(db, userId, id, action === 'publish') })
    }
    if (req.method === 'DELETE') {
      await getPage(db, userId, id)
      check(await db.from('landing_pages').delete().eq('id', id).eq('user_id', userId))
      return res.status(200).json({ ok: true })
    }
    res.setHeader('Allow', 'GET, PUT, POST, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
