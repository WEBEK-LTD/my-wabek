// Files a person may send in a chat: types and sizes. Pure and browser-safe: the
// pages check a file before the upload, the server checks it again.

// WhatsApp takes 16 MB for media and 100 MB for documents; documents are capped at
// the size of the storage bucket (migration 397).
export const MAX_MEDIA_BYTES = 16 * 1024 * 1024
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024

/** MIME type → extension the server gives the stored file. */
export const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/3gpp': '3gp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/amr': 'amr',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
}

// Non-standard names some browsers/OSes send for the same formats
const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg',
  'audio/mp3': 'audio/mpeg', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4',
  'audio/x-aac': 'audio/aac', 'audio/aacp': 'audio/aac', 'audio/opus': 'audio/ogg',
  'video/3gp': 'video/3gpp',
}
const EXT_ALIASES: Record<string, string> = { jpeg: 'jpg', opus: 'ogg', oga: 'ogg', '3gpp': '3gp' }

/** "audio/ogg; codecs=opus" → "audio/ogg" (lower-case, no parameters, aliases resolved). */
export function baseMime(mime: string | null | undefined): string {
  const m = String(mime || '').split(';')[0].trim().toLowerCase()
  return MIME_ALIASES[m] || m
}

export function isAllowedMime(mime: string): boolean {
  return Object.prototype.hasOwnProperty.call(ALLOWED_MIME, baseMime(mime))
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document'
export const mediaKind = (mime: string): MediaKind => {
  const m = baseMime(mime).split('/')[0]
  return m === 'image' || m === 'video' || m === 'audio' ? m : 'document'
}

export const maxBytesForMime = (mime: string): number => (mediaKind(mime) === 'document' ? MAX_DOCUMENT_BYTES : MAX_MEDIA_BYTES)

/** Type of a chosen file. Some systems report none, or a name of their own: then its extension decides. */
export function mimeOfFile(name: string, type: string): string | null {
  if (isAllowedMime(type)) return baseMime(type)
  const ext = name.toLowerCase().split('.').pop() || ''
  const wanted = EXT_ALIASES[ext] || ext
  return Object.keys(ALLOWED_MIME).find(m => ALLOWED_MIME[m] === wanted) || null
}

/** `accept` of a file input: exactly the types that can be sent. */
export const acceptTypes = (kinds: MediaKind[] = ['image', 'video', 'audio', 'document']): string =>
  Object.entries(ALLOWED_MIME).filter(([m]) => kinds.includes(mediaKind(m))).flatMap(([m, ext]) => [m, `.${ext}`]).join(',')

export type UploadProblem = 'file_type' | 'file_mov' | 'file_heic' | 'file_empty' | 'file_too_large'

/** Why a chosen file cannot be sent; null when it can. */
export function fileProblem(file: { name: string; type: string; size: number }): UploadProblem | null {
  const mime = mimeOfFile(file.name, file.type)
  if (!mime) return /\.mov$/i.test(file.name) || file.type === 'video/quicktime' ? 'file_mov' : /\.hei[cf]$/i.test(file.name) || /^image\/hei[cf]/.test(file.type) ? 'file_heic' : 'file_type'
  if (!file.size) return 'file_empty'
  return file.size > maxBytesForMime(mime) ? 'file_too_large' : null
}
