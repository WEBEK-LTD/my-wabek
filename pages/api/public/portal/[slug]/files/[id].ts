import type { NextApiRequest, NextApiResponse } from 'next'
import { requirePortalSession, sendError, logActivity } from '@/lib/portal/server'
import { fileForDownload } from '@/lib/portal/data'
import { signedFileUrl } from '@/lib/crm-support/files-storage'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET /api/public/portal/:slug/files/:id — redirect to a 60-second download link of a file shared with ME. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  if (!ctx.portal.sections.files) return res.status(404).json({ error: 'Not found' })
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const f = await fileForDownload(ctx.db, ctx.scope, id)
    if (!f) return res.status(404).json({ error: 'Not found' })
    const url = f.storage_path ? await signedFileUrl(f.storage_path, { expiresIn: 60, download: f.name })
      : (f.external_url && /^https:\/\//.test(f.external_url) ? f.external_url : null)
    if (!url) return res.status(404).json({ error: 'Not found' })
    await logActivity(ctx.db, ctx.scope.userId, ctx.scope.contactId, 'file_downloaded', { file_id: id })
    res.setHeader('Location', url)
    return res.status(302).end()
  } catch (e) {
    return sendError(res, e)
  }
}
