// Files for chats, groups and WhatsApp Channels, up to 50 MB: the browser sends the file
// straight to storage (the host refuses request bodies over about 6 MB), then the server
// checks it and gives its public address.
//   POST { action: 'start', mime_type, size }        → { upload_id, upload_url }
//   (the browser PUTs the file to upload_url)
//   POST { action: 'finish', upload_id, filename }   → { url, mimeType, filename, sizeBytes }
// ./chat-upload takes the file itself (apps up to 1.1.0).
import type { NextApiRequest, NextApiResponse } from 'next'
import { finishMediaUpload, isAllowedMime, isUploadId, maxBytesForMime, sanitizeDisplayFilename, startMediaUpload } from '@/lib/media-storage'
import { refuseUpload, requireUploader } from '@/lib/media-upload-access'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUploader(req, res)
  if (!user) return
  const body = (req.body || {}) as Record<string, unknown>
  try {
    if (body.action === 'start') {
      const mime = String(body.mime_type || ''), size = Number(body.size)
      if (!isAllowedMime(mime)) return refuseUpload(res, 'file_type')
      if (!(size > 0)) return refuseUpload(res, 'file_empty')
      if (size > maxBytesForMime(mime)) return refuseUpload(res, 'file_too_large', mime)
      const up = await startMediaUpload(user.userId, mime)
      if (up === 'busy') return refuseUpload(res, 'uploads_busy')
      if (!up) return refuseUpload(res, 'upload_failed')
      return res.status(200).json({ upload_id: up.uploadId, upload_url: up.url })
    }
    if (body.action === 'finish') {
      if (!isUploadId(body.upload_id)) return res.status(400).json({ error: 'Invalid upload_id', code: 'invalid_input' })
      const file = await finishMediaUpload(user.userId, body.upload_id)
      if ('error' in file) return refuseUpload(res, file.error)
      return res.status(200).json({ url: file.url, mimeType: file.mimeType, filename: sanitizeDisplayFilename(body.filename as string), sizeBytes: file.size })
    }
    return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
  } catch (e) {
    console.error('[media-upload] error:', (e as Error)?.message)
    return refuseUpload(res, 'upload_failed')
  }
}
