// Customer file library (#79).
//   GET  /api/crm/files[?contact_id=…]  → { files, usage: { used_bytes, limit_mb } }   files of the customers the person may see
//        (members limited to some numbers: chat media of those numbers only)
//   POST /api/crm/files (multipart: contact_id, category?, note?, file) → { file }
//     Only files up to about 4.5 MB arrive this way on the live site; the dashboard uses ./upload.
import type { NextApiRequest, NextApiResponse } from 'next'
import Busboy from 'busboy'
import { supabaseAdmin } from '@/lib/supabase'
import { baseMime } from '@/lib/media-storage'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { FILE_MIME_EXT, MAX_FILE_BYTES } from '@/lib/crm-support/file-types'
import { FILE_COLUMNS, FILE_CONTENT_ERROR, FILE_TYPE_ERROR, addStoredFile, canStoreFile, fileContentOk, fileOut, listFiles, storageQuota } from '@/lib/crm-support/files'
import { uploadPrivateFile } from '@/lib/crm-support/files-storage'
import { getAllowedInstances } from '@/lib/inbox-access'
import { recordAccess, recordVisible } from '@/lib/governance/scope'

export const config = { api: { bodyParser: false } }

class UploadError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message) }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_contact_files')
  if (!caller) return
  const db = supabaseAdmin()
  const access = await recordAccess(caller.user)

  if (req.method === 'GET') {
    const contactId = req.query.contact_id
    if (contactId !== undefined && !isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
    if (contactId !== undefined && !(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found' })
    try {
      const instances = await getAllowedInstances(db, caller.actorId, caller.ownerId)
      const [files, quota] = await Promise.all([
        listFiles(caller.ownerId, FILE_COLUMNS, { contactId, instances, access, limit: 500 }),
        storageQuota(caller.ownerId, caller.plan),
      ])
      return res.status(200).json({
        files: files.map(fileOut),
        usage: { used_bytes: quota.usedBytes, limit_mb: quota.limitMb },
      })
    } catch (e) { return dbFail(res, 'files.list', e as Error) }
  }

  // POST — upload
  try {
    const { buffer, mimeType: declared, filename, fields } = await parseUpload(req)
    const contactId = fields.contact_id
    if (!isUuid(contactId)) return res.status(400).json({ error: 'contact_id required' })
    if (!buffer.length) return res.status(400).json({ error: 'file required' })
    const mime = baseMime(declared)
    const ext = FILE_MIME_EXT[mime]
    if (!ext) return res.status(415).json(FILE_TYPE_ERROR)
    if (!fileContentOk(buffer, mime)) return res.status(415).json(FILE_CONTENT_ERROR)
    if (!(await canStoreFile(res, caller, contactId, buffer.length))) return

    const path = await uploadPrivateFile(buffer, { ownerId: caller.ownerId, contactId, mimeType: mime, ext })
    if (!path) return res.status(500).json({ error: 'Upload failed. Try again.' })

    return await addStoredFile(res, caller, { contactId, path, name: filename, mime, size: buffer.length, category: fields.category, note: fields.note })
  } catch (err) {
    if (err instanceof UploadError) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('[crm-files] upload error:', err instanceof Error ? err.message : err)
    return res.status(500).json({ error: 'Upload failed. Try again.' })
  }
}

function parseUpload(req: NextApiRequest): Promise<{ buffer: Buffer; mimeType: string; filename: string; fields: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    let bb: ReturnType<typeof Busboy>
    try {
      bb = Busboy({ headers: req.headers, limits: { fileSize: MAX_FILE_BYTES, files: 1 } })
    } catch {
      return reject(new UploadError(400, 'Expected multipart/form-data'))
    }
    const fields: Record<string, string> = {}
    const chunks: Buffer[] = []
    let mimeType = 'application/octet-stream'
    let filename = 'file'
    let gotFile = false
    let tooBig = false
    bb.on('field', (name, value) => { if (name.length < 40) fields[name] = String(value).slice(0, 1000) })
    bb.on('file', (_name, stream, info) => {
      if (gotFile) { stream.resume(); return }
      gotFile = true
      mimeType = info.mimeType || mimeType
      filename = info.filename || filename
      stream.on('data', (d: Buffer) => chunks.push(d))
      stream.on('limit', () => { tooBig = true })
    })
    bb.on('error', () => reject(new UploadError(400, 'Malformed upload')))
    bb.on('finish', () => {
      if (tooBig) return reject(new UploadError(413, `File too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB)`, 'file_too_large'))
      if (!gotFile) return reject(new UploadError(400, 'No file in upload'))
      resolve({ buffer: Buffer.concat(chunks), mimeType, filename, fields })
    })
    req.pipe(bb)
  })
}
