// Customer file library (#79).
//   GET  /api/crm/files[?contact_id=…]  → { files, usage: { used_bytes, limit_mb } }   files of the customers the person may see
//   POST /api/crm/files (multipart: contact_id, category?, note?, file) → { file }
import type { NextApiRequest, NextApiResponse } from 'next'
import Busboy from 'busboy'
import { supabaseAdmin } from '@/lib/supabase'
import { baseMime } from '@/lib/media-storage'
import { requireCrm, dbFail, isUuid, str } from '@/lib/crm-support/server'
import { FILE_MIME_EXT, MAX_FILE_BYTES, categoryForMime, cleanFileName, fitsQuota, isCategory } from '@/lib/crm-support/file-types'
import { fileContentOk, fileOut, storageQuota } from '@/lib/crm-support/files'
import { uploadPrivateFile } from '@/lib/crm-support/files-storage'
import { applyContactAccess, innerContact, recordAccess, recordVisible } from '@/lib/governance/scope'

export const config = { api: { bodyParser: false } }

const COLUMNS = 'id, contact_id, name, mime_type, size_bytes, category, source, note, contract_id, message_id, uploaded_by, created_at, storage_path, external_url'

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
    const list = (select: string) => db.from('contact_files').select(select).eq('user_id', caller.ownerId).order('created_at', { ascending: false }).limit(500)
    let q
    if (contactId !== undefined) {
      if (!isUuid(contactId)) return res.status(400).json({ error: 'Invalid contact_id' })
      if (!(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found' })
      q = list(COLUMNS).eq('contact_id', contactId)
    } else q = applyContactAccess(list(innerContact(COLUMNS, access)), access)
    const [{ data, error }, quota] = await Promise.all([q, storageQuota(caller.ownerId, caller.plan)])
    if (error) return dbFail(res, 'files.list', error)
    return res.status(200).json({
      files: (data || []).map(r => { const { contacts: _c, ...file } = r as unknown as Record<string, unknown>; return fileOut(file) }),
      usage: { used_bytes: quota.usedBytes, limit_mb: quota.limitMb },
    })
  }

  // POST — upload
  try {
    const { buffer, mimeType: declared, filename, fields } = await parseUpload(req)
    const contactId = fields.contact_id
    if (!isUuid(contactId)) return res.status(400).json({ error: 'contact_id required' })
    if (!buffer.length) return res.status(400).json({ error: 'file required' })
    const mime = baseMime(declared)
    const ext = FILE_MIME_EXT[mime]
    if (!ext) return res.status(415).json({ error: 'File type not supported. Allowed: images, PDF, Word, Excel, PowerPoint, text and CSV.', code: 'file_type' })
    if (!fileContentOk(buffer, mime)) return res.status(415).json({ error: 'File content does not match its type', code: 'file_type' })

    const { data: contact, error: cErr } = await db.from('contacts').select('id').eq('id', contactId).eq('user_id', caller.ownerId).maybeSingle()
    if (cErr) return dbFail(res, 'files.contact', cErr)
    if (!contact || !(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found' })

    const quota = await storageQuota(caller.ownerId, caller.plan)
    if (!fitsQuota(quota.usedBytes, buffer.length, quota.limitMb)) {
      return res.status(403).json({ error: 'Your file storage is full. Delete files or upgrade your plan.', code: 'storage_full', limit_mb: quota.limitMb, used_bytes: quota.usedBytes })
    }

    const path = await uploadPrivateFile(buffer, { ownerId: caller.ownerId, contactId, mimeType: mime, ext })
    if (!path) return res.status(500).json({ error: 'Upload failed. Try again.' })

    const category = isCategory(fields.category) ? fields.category : categoryForMime(mime)
    const { data, error } = await db.from('contact_files').insert({
      user_id: caller.ownerId,
      contact_id: contactId,
      name: cleanFileName(filename, `file.${ext}`),
      mime_type: mime,
      size_bytes: buffer.length,
      category,
      source: 'upload',
      storage_path: path,
      note: str(fields.note, 500),
      uploaded_by: caller.actorId,
    }).select(COLUMNS).single()
    if (error) return dbFail(res, 'files.insert', error)
    return res.status(201).json({ file: fileOut(data as Record<string, unknown>) })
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
