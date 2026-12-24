// Who may upload a file to send, and the refusals of the two upload routes
// (pages/api/whatsapp/{media-upload,chat-upload}.ts). Server-only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { memberCan, requireAuth } from './auth'
import { maxBytesForMime } from './media-types'

/** Files are sent from the inbox, to groups and Channels, and in campaigns: edit rights on one of them are enough. */
export async function requireUploader(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAuth(req, res)
  if (!user) return null
  if ((['inbox', 'channels', 'campaigns'] as const).some(area => memberCan(user, area, 'POST'))) return user
  res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
  return null
}

const REFUSALS = {
  file_type: [415, 'File type not supported. Allowed: images (jpg, png, webp, gif), video (mp4, 3gp), audio (ogg, mp3, aac, m4a, amr), PDF, Office documents, plain text.'],
  file_mismatch: [415, 'File content does not match its type'],
  file_too_large: [413, 'File too large'],
  file_empty: [400, 'file required'],
  upload_missing: [400, 'The upload did not finish. Try again.'],
  uploads_busy: [429, 'Too many files are being uploaded. Try again later.'],
  upload_failed: [500, 'Upload failed'],
} as const

export type UploadRefusal = keyof typeof REFUSALS

export function refuseUpload(res: NextApiResponse, code: UploadRefusal, mime?: string) {
  const [status, error] = REFUSALS[code]
  const max = mime ? Math.round(maxBytesForMime(mime) / 1024 / 1024) : null
  return res.status(status).json({ error: max ? `${error} (max ${max}MB)` : error, code, ...(max ? { max_mb: max } : {}) })
}
