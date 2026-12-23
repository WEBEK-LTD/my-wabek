// Customer files up to 25 MB: the browser sends the file straight to private storage
// (the host refuses request bodies over 6 MB), then the server checks and adds it.
//   POST { action: 'start', contact_id, mime_type, size }                     → { upload_id, upload_url }
//   (the browser PUTs the file to upload_url)
//   POST { action: 'finish', upload_id, contact_id, name, category?, note? }  → 201 { file }
import type { NextApiRequest, NextApiResponse } from 'next'
import { baseMime } from '@/lib/media-storage'
import { requireCrm, isUuid } from '@/lib/crm-support/server'
import { FILE_MIME_EXT, MAX_FILE_BYTES } from '@/lib/crm-support/file-types'
import { FILE_CONTENT_ERROR, FILE_TYPE_ERROR, addStoredFile, canStoreFile, fileContentOk } from '@/lib/crm-support/files'
import { acceptUpload, dropUpload, incomingBytes, isUploadId, readUpload, startUpload } from '@/lib/crm-support/files-storage'

const TOO_LARGE = { error: `File too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB)`, code: 'file_too_large' }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_contact_files')
  if (!caller) return
  const body = (req.body || {}) as Record<string, unknown>
  const contactId = body.contact_id
  if (!isUuid(contactId)) return res.status(400).json({ error: 'contact_id required' })

  if (body.action === 'start') {
    const ext = FILE_MIME_EXT[String(body.mime_type)]
    const size = Number(body.size)
    if (!ext) return res.status(415).json(FILE_TYPE_ERROR)
    if (!(size > 0)) return res.status(400).json({ error: 'file required' })
    if (size > MAX_FILE_BYTES) return res.status(413).json(TOO_LARGE)
    if (!(await canStoreFile(res, caller, contactId, size + await incomingBytes(caller.ownerId)))) return
    const up = await startUpload(caller.ownerId, ext)
    if (!up) return res.status(500).json({ error: 'Upload failed. Try again.' })
    return res.status(200).json({ upload_id: up.uploadId, upload_url: up.url })
  }

  if (body.action === 'finish') {
    const uploadId = body.upload_id
    const mime = isUploadId(uploadId) && Object.keys(FILE_MIME_EXT).find(m => FILE_MIME_EXT[m] === uploadId.split('.')[1])
    if (!isUploadId(uploadId) || !mime) return res.status(400).json({ error: 'Invalid upload_id' })
    const file = await readUpload(caller.ownerId, uploadId)
    if (!file?.size) return res.status(400).json({ error: 'The upload did not finish. Try again.', code: 'upload_missing' })
    // What the browser announced is not trusted: size, stored type and content are those of the object.
    const refused = file.size > MAX_FILE_BYTES ? { status: 413, ...TOO_LARGE }
      : baseMime(file.type) !== mime || !fileContentOk(file.head, mime) ? { status: 415, ...FILE_CONTENT_ERROR } : null
    if (refused) {
      await dropUpload(caller.ownerId, uploadId)
      return res.status(refused.status).json({ error: refused.error, code: refused.code })
    }
    if (!(await canStoreFile(res, caller, contactId, file.size))) return void await dropUpload(caller.ownerId, uploadId)
    const path = await acceptUpload(caller.ownerId, uploadId, contactId)
    if (!path) return res.status(500).json({ error: 'Upload failed. Try again.' })
    return addStoredFile(res, caller, { contactId, path, name: body.name, mime, size: file.size, category: body.category, note: body.note })
  }

  return res.status(400).json({ error: 'Unknown action' })
}
