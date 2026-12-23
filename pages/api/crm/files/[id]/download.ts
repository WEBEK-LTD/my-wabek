// GET /api/crm/files/:id/download[?inline=1] → 302 to a 60-second signed URL
// (chat media: its stored media URL). Used for previews (inline) and downloads.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { signedFileUrl } from '@/lib/crm-support/files-storage'
import { mayOpenFile } from '@/lib/crm-support/files'
import { getAllowedInstances } from '@/lib/inbox-access'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_contact_files')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('contact_files')
    .select('contact_id, name, source, message_id, storage_path, external_url').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'files.download', error)
  try {
    if (!row || await outOfScope(caller.user, 'contact', row.contact_id) || !(await mayOpenFile(row, await getAllowedInstances(db, caller.actorId, caller.ownerId)))) return res.status(404).json({ error: 'File not found' })
  } catch (e) { return dbFail(res, 'files.access', e as Error) }

  res.setHeader('Cache-Control', 'private, no-store')
  if (!row.storage_path) {
    if (row.external_url && /^https:\/\//i.test(row.external_url)) return res.redirect(302, row.external_url)
    return res.status(404).json({ error: 'File not available' })
  }
  const inline = req.query.inline === '1'
  const url = await signedFileUrl(row.storage_path, { expiresIn: 60, download: inline ? null : row.name })
  if (!url) return res.status(502).json({ error: 'Could not open the file. Try again.' })
  return res.redirect(302, url)
}
