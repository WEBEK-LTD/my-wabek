// Email channel attachments — pure rules (no I/O), shared by the inbound
// webhook, the inbox reply and the dashboard. Unit-tested in
// tests/channels/email-attachments.test.ts.
//
// Inbound: up to EMAIL_MAX_FILES files, each ≤ EMAIL_MAX_FILE_BYTES and
// together ≤ EMAIL_MAX_TOTAL_BYTES, of the media-storage allowlist types
// (images, video, audio, PDF, Office documents, plain text). Anything else is
// dropped and listed on the message (meta.attachments_skipped) so the team
// knows a file was not kept. Files are re-hosted with uploadMediaBuffer
// (strict allowlist + magic-byte check) — the same storage as WhatsApp media.

export const EMAIL_MAX_FILES = 10
export const EMAIL_MAX_FILE_BYTES = 10 * 1024 * 1024
export const EMAIL_MAX_TOTAL_BYTES = 20 * 1024 * 1024

/** Same list as lib/media-storage ALLOWED_MIME (kept here to stay import-free). */
export const EMAIL_ATTACHMENT_MIME = [
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/3gpp',
  'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/mp4', 'audio/amr',
  'application/pdf', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
] as const

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', '3gp': 'video/3gpp', ogg: 'audio/ogg', mp3: 'audio/mpeg', aac: 'audio/aac', m4a: 'audio/mp4', amr: 'audio/amr',
  pdf: 'application/pdf', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
}
const ALIASES: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'audio/mp3': 'audio/mpeg', 'audio/x-m4a': 'audio/mp4' }

/** Declared type, else guessed from the file extension ('' when unknown). */
export function attachmentMime(declared: string | null | undefined, filename: string | null | undefined): string {
  const m = String(declared || '').split(';')[0].trim().toLowerCase()
  const base = ALIASES[m] || m
  if (base && base !== 'application/octet-stream' && base !== 'binary/octet-stream') return base
  const ext = String(filename || '').split('.').pop()?.toLowerCase() || ''
  return EXT_MIME[ext] || base || ''
}

export const isAllowedAttachmentMime = (mime: string) => (EMAIL_ATTACHMENT_MIME as readonly string[]).includes(mime)

/** messages.type of an attachment. */
export function attachmentKind(mime: string): 'image' | 'video' | 'audio' | 'document' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'document'
}

export interface AttachmentCandidate { filename: string | null; mime: string | null; size: number; inline?: boolean }
export type SkipReason = 'type' | 'too_large' | 'total_size' | 'too_many' | 'empty'

/**
 * Which inbound files are kept: in order, allowed type, per-file and total
 * size, file count. Inline images of a signature (inline + image ≤ 20 KB) are
 * ignored silently — they are logos, not customer files.
 */
export function selectEmailAttachments<T extends AttachmentCandidate>(files: T[]): { keep: (T & { mime: string })[]; skipped: { filename: string | null; reason: SkipReason }[] } {
  const keep: (T & { mime: string })[] = []
  const skipped: { filename: string | null; reason: SkipReason }[] = []
  let total = 0
  for (const f of files) {
    const mime = attachmentMime(f.mime, f.filename)
    if (f.inline && mime.startsWith('image/') && f.size <= 20 * 1024) continue
    if (!f.size) { skipped.push({ filename: f.filename, reason: 'empty' }); continue }
    if (!isAllowedAttachmentMime(mime)) { skipped.push({ filename: f.filename, reason: 'type' }); continue }
    if (f.size > EMAIL_MAX_FILE_BYTES) { skipped.push({ filename: f.filename, reason: 'too_large' }); continue }
    if (keep.length >= EMAIL_MAX_FILES) { skipped.push({ filename: f.filename, reason: 'too_many' }); continue }
    if (total + f.size > EMAIL_MAX_TOTAL_BYTES) { skipped.push({ filename: f.filename, reason: 'total_size' }); continue }
    total += f.size
    keep.push({ ...f, mime })
  }
  return { keep, skipped }
}

/** Messenger lets a person send up to 30 pictures in one message. */
const MAX_SHOWN = 30

/** One stored attachment (messages.meta.attachments[]). */
export interface StoredAttachment { url: string; mime: string; filename: string | null; size: number }

/** meta.attachments of a message row, validated (the dashboard renders these). */
export function attachmentsOf(meta: unknown): StoredAttachment[] {
  const list = (meta && typeof meta === 'object' ? (meta as { attachments?: unknown }).attachments : null)
  if (!Array.isArray(list)) return []
  return list.flatMap(a => {
    const x = (a || {}) as Record<string, unknown>
    const url = typeof x.url === 'string' && /^https:\/\//i.test(x.url) ? x.url : ''
    if (!url) return []
    return [{ url, mime: typeof x.mime === 'string' ? x.mime : 'application/octet-stream', filename: typeof x.filename === 'string' ? x.filename : null, size: Number(x.size) || 0 }]
  }).slice(0, MAX_SHOWN)
}
