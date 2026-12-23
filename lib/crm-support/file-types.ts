// Customer file library — file kinds (pure, browser-safe).

export const FILE_CATEGORIES = ['image', 'document', 'id', 'contract', 'invoice', 'other'] as const
export type FileCategory = (typeof FILE_CATEGORIES)[number]

export const FILE_SOURCES = ['upload', 'chat', 'contract', 'api'] as const
export type FileSource = (typeof FILE_SOURCES)[number]

/** Max size of one uploaded file. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024

/** MIME types accepted in the library → stored extension. */
export const FILE_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
}

/** MIME type of a chosen file, by its extension first: browsers report .csv as Excel and .heic as nothing. */
export function fileMime(name: string, type: string): string | null {
  const ext = name.toLowerCase().split('.').pop()
  const known = Object.keys(FILE_MIME_EXT).find(m => FILE_MIME_EXT[m] === (ext === 'jpeg' ? 'jpg' : ext))
  return known || (FILE_MIME_EXT[type] ? type : null)
}

export const isCategory = (v: unknown): v is FileCategory => typeof v === 'string' && (FILE_CATEGORIES as readonly string[]).includes(v)

/** Default category of a file from its MIME type. */
export function categoryForMime(mime: string | null | undefined): FileCategory {
  const m = String(mime || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m === 'application/pdf' || m.includes('word') || m.includes('sheet') || m.includes('excel') || m.includes('presentation') || m.includes('powerpoint') || m.startsWith('text/')) return 'document'
  return 'other'
}

/** Kind used for the icon / preview. */
export function previewKind(mime: string | null | undefined): 'image' | 'pdf' | 'video' | 'audio' | 'sheet' | 'doc' | 'file' {
  const m = String(mime || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  if (m.includes('sheet') || m.includes('excel') || m === 'text/csv') return 'sheet'
  if (m.includes('word') || m.includes('presentation') || m.includes('powerpoint') || m.startsWith('text/')) return 'doc'
  return 'file'
}

/** "1.4 MB" style size (number formatting left to the caller's locale). */
export function sizeParts(bytes: number): { value: number; unit: 'B' | 'KB' | 'MB' | 'GB' } {
  if (bytes < 1024) return { value: bytes, unit: 'B' }
  if (bytes < 1024 ** 2) return { value: Math.round((bytes / 1024) * 10) / 10, unit: 'KB' }
  if (bytes < 1024 ** 3) return { value: Math.round((bytes / 1024 ** 2) * 10) / 10, unit: 'MB' }
  return { value: Math.round((bytes / 1024 ** 3) * 100) / 100, unit: 'GB' }
}

/**
 * Whether `incoming` bytes fit in the account's storage allowance
 * (limitMb: -1 = unlimited, 0 = none).
 */
export function fitsQuota(usedBytes: number, incoming: number, limitMb: number): boolean {
  if (limitMb < 0) return true
  return usedBytes + incoming <= limitMb * 1024 * 1024
}

/** Safe display name: no path parts or control characters, max 200 chars. */
export function cleanFileName(name: unknown, fallback = 'file'): string {
  const s = String(name ?? '').split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim()
  return (s || fallback).slice(0, 200)
}
