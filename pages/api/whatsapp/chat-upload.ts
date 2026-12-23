import { NextApiRequest, NextApiResponse } from 'next'
import { refuseUpload, requireUploader, type UploadRefusal } from '@/lib/media-upload-access'
import {
  uploadMediaBuffer, isAllowedMime, contentMatchesMime, maxBytesForMime, baseMime,
  sanitizeDisplayFilename, MAX_DOCUMENT_BYTES,
} from '@/lib/media-storage'
import Busboy from 'busboy'

// The file itself in the request, for apps up to 1.1.0. The host takes about 6 MB this way:
// the pages use ./media-upload.
export const config = { api: { bodyParser: false } }

class UploadError extends Error {
  constructor(public status: number, message: string, public code?: UploadRefusal) { super(message) }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUploader(req, res)
  if (!user) return

  try {
    const { buffer, mimeType: declared, filename } = await parseUpload(req)
    if (!buffer || !buffer.length) return refuseUpload(res, 'file_empty')

    const mimeType = baseMime(declared)
    if (!isAllowedMime(mimeType)) return refuseUpload(res, 'file_type')
    if (buffer.length > maxBytesForMime(mimeType)) return refuseUpload(res, 'file_too_large', mimeType)
    if (!contentMatchesMime(buffer, mimeType)) return refuseUpload(res, 'file_mismatch')

    const uploaded = await uploadMediaBuffer(buffer, { userId: user.userId, mimeType, strict: true })
    if (!uploaded) return refuseUpload(res, 'upload_failed')

    return res.status(200).json({
      url: uploaded.url,
      mimeType: uploaded.mimeType,
      // Display name only (e.g. WhatsApp document filename) — never used in storage paths
      filename: sanitizeDisplayFilename(filename),
      sizeBytes: buffer.length,
    })
  } catch (err: any) {
    if (err instanceof UploadError) return res.status(err.status).json({ error: err.message, code: err.code })
    console.error('[chat-upload] error:', err?.message)
    return refuseUpload(res, 'upload_failed')
  }
}

function parseUpload(req: NextApiRequest): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
  return new Promise((resolve, reject) => {
    let bb: ReturnType<typeof Busboy>
    try {
      bb = Busboy({ headers: req.headers, limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } })
    } catch {
      return reject(new UploadError(400, 'Expected multipart/form-data'))
    }
    let mimeType = 'application/octet-stream'
    let filename = 'file'
    const chunks: Buffer[] = []
    let gotFile = false

    bb.on('file', (_name, stream, info) => {
      if (gotFile) { stream.resume(); return }
      gotFile = true
      mimeType = info.mimeType || mimeType
      filename = info.filename || filename
      stream.on('data', (d: Buffer) => chunks.push(d))
      stream.on('limit', () => reject(new UploadError(413, `File too large (max ${MAX_DOCUMENT_BYTES / 1024 / 1024}MB)`, 'file_too_large')))
    })
    bb.on('error', () => reject(new UploadError(400, 'Malformed upload')))
    bb.on('finish', () => {
      if (!gotFile) return reject(new UploadError(400, 'No file in upload'))
      resolve({ buffer: Buffer.concat(chunks), mimeType, filename })
    })
    req.pipe(bb)
  })
}
