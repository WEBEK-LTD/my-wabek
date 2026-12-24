// One library file: PATCH { name?, category?, note? } · DELETE (removes the stored object).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid, str } from '@/lib/crm-support/server'
import { cleanFileName, isCategory } from '@/lib/crm-support/file-types'
import { removePrivateFiles } from '@/lib/crm-support/files-storage'
import { mayOpenFile } from '@/lib/crm-support/files'
import { getAllowedInstances } from '@/lib/inbox-access'
import { outOfScope } from '@/lib/governance/scope'

const COLUMNS = 'id, contact_id, name, mime_type, size_bytes, category, source, note, contract_id, message_id, uploaded_by, created_at, storage_path, external_url'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_contact_files')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()

  const { data: row, error } = await db.from('contact_files').select(COLUMNS).eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'files.get', error)
  try {
    if (!row || await outOfScope(caller.user, 'contact', row.contact_id) || !(await mayOpenFile(row, await getAllowedInstances(db, caller.actorId, caller.ownerId)))) return res.status(404).json({ error: 'File not found' })
  } catch (e) { return dbFail(res, 'files.access', e as Error) }

  if (req.method === 'DELETE') {
    const { error: dErr } = await db.from('contact_files').delete().eq('id', id).eq('user_id', caller.ownerId)
    if (dErr) return dbFail(res, 'files.delete', dErr)
    if (row.storage_path) await removePrivateFiles([row.storage_path])
    return res.status(200).json({ ok: true })
  }

  const body = (req.body || {}) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  if (body.name !== undefined) {
    const name = cleanFileName(body.name, '')
    if (!name) return res.status(400).json({ error: 'Name required' })
    patch.name = name
  }
  if (body.category !== undefined) {
    if (!isCategory(body.category)) return res.status(400).json({ error: 'Invalid category' })
    patch.category = body.category
  }
  if (body.note !== undefined) patch.note = str(body.note, 500)
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
  const { data, error: uErr } = await db.from('contact_files').update(patch).eq('id', id).eq('user_id', caller.ownerId).select(COLUMNS).single()
  if (uErr) return dbFail(res, 'files.update', uErr)
  const { storage_path: _p, external_url: _u, ...file } = data as Record<string, unknown>
  return res.status(200).json({ file: { ...file, has_preview: true } })
}
