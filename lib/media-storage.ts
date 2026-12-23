// Shared media storage helper for /dashboard/chat attachments.
// Used for: (1) re-hosting inbound media (Meta URLs expire in minutes; WA Web
// media arrives as data: URLs), (2) hosting outbound files uploaded by an
// agent before sending.
//
// Isolated module — any failure here must never break text message
// send/receive. Callers should wrap usage in try/catch and fall back
// gracefully (e.g. store "[image]" placeholder content) on failure.
//
// Paths are `${userId}/${randomUUID()}.${ext}` — unguessable, with the
// extension chosen by the server from the MIME type (never from a client
// filename). The bucket stays public so links to media already sent keep
// working; moving to signed URLs is a separate migration.

import { randomUUID } from 'crypto'
import { supabaseAdmin } from './supabase'
import { assertPublicUrl } from './security'
import { ALLOWED_MIME, MAX_DOCUMENT_BYTES, MAX_MEDIA_BYTES, baseMime, isAllowedMime, maxBytesForMime } from './media-types'

const BUCKET = 'wa-media'
let bucketEnsured = false

export { MAX_MEDIA_BYTES, MAX_DOCUMENT_BYTES, baseMime, isAllowedMime, maxBytesForMime }

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false
  return bytes.every((b, i) => buf[offset + i] === b)
}
const ascii = (s: string) => Array.from(s).map(c => c.charCodeAt(0))

/**
 * Checks the file's magic bytes against its declared MIME type.
 * Returns false when the content clearly is not what the client claims.
 */
export function contentMatchesMime(buf: Buffer, mime: string): boolean {
  const m = baseMime(mime)
  const isFtyp = startsWith(buf, ascii('ftyp'), 4)
  switch (m) {
    case 'image/jpeg': return startsWith(buf, [0xff, 0xd8, 0xff])
    case 'image/png':  return startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'image/gif':  return startsWith(buf, ascii('GIF87a')) || startsWith(buf, ascii('GIF89a'))
    case 'image/webp': return startsWith(buf, ascii('RIFF')) && startsWith(buf, ascii('WEBP'), 8)
    case 'video/mp4':
    case 'video/3gpp':
    case 'audio/mp4':  return isFtyp
    case 'audio/ogg':  return startsWith(buf, ascii('OggS'))
    case 'audio/mpeg': return startsWith(buf, ascii('ID3')) || (buf.length > 1 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    case 'audio/aac':  return buf.length > 1 && buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0
    case 'audio/amr':  return startsWith(buf, ascii('#!AMR'))
    case 'application/pdf': return startsWith(buf, ascii('%PDF-'))
    case 'application/msword':
    case 'application/vnd.ms-excel':
    case 'application/vnd.ms-powerpoint':
      return startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return startsWith(buf, [0x50, 0x4b, 0x03, 0x04])
    case 'text/plain': {
      // Plain text: no NUL bytes and no HTML/script markup at the start.
      const head = buf.subarray(0, 8192)
      if (head.includes(0)) return false
      return !/^\s*<(!doctype|html|script|svg|\?xml)/i.test(head.toString('utf8'))
    }
    default: return false
  }
}

/** Display-only filename: no path parts or control characters, bounded length. */
export function sanitizeDisplayFilename(name: string | null | undefined, fallback = 'file'): string {
  const base = String(name || '').split(/[\\/]/).pop() || ''
  const clean = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
  return clean || fallback
}

function storageHost(): string | null {
  try {
    const u = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_DATABASE_URL ||
      process.env.SUPABASE_DATABASE_URL || process.env.SUPABASE_URL || ''
    return u ? new URL(u).hostname : null
  } catch { return null }
}

/**
 * SSRF guard for any URL we hand to Meta or the Baileys server for fetching.
 * Allows https URLs on our own Supabase storage host, or https URLs whose host
 * resolves only to public addresses. Throws otherwise.
 */
export async function assertSafeMediaUrl(raw: string): Promise<string> {
  let url: URL
  try { url = new URL(String(raw)) } catch { throw new Error('Invalid media URL') }
  if (url.protocol !== 'https:') throw new Error('Media URL must use https')
  if (url.username || url.password) throw new Error('Media URL not allowed')
  const own = storageHost()
  if (own && url.hostname === own) return url.toString()
  await assertPublicUrl(url.toString(), { httpsOnly: true })
  return url.toString()
}

async function ensureBucket(): Promise<void> {
  if (bucketEnsured) return
  try {
    const db = supabaseAdmin()
    const { data: buckets } = await db.storage.listBuckets()
    const exists = buckets?.some(b => b.name === BUCKET)
    if (!exists) {
      await db.storage.createBucket(BUCKET, { public: true, fileSizeLimit: '50MB' })
    }
    bucketEnsured = true
  } catch (err) {
    // Non-fatal — upload will simply fail and caller handles it
    console.error('[media-storage] ensureBucket failed:', err instanceof Error ? err.message : err)
  }
}

export interface UploadResult {
  url: string
  path: string
  mimeType: string
}

/**
 * Upload a buffer to permanent storage and return its public URL.
 * Returns null on any failure (caller must handle gracefully).
 *
 * `strict: true` (agent uploads): the MIME must be on the allowlist.
 * Otherwise (inbound media from customers) unknown types are stored as
 * application/octet-stream so the browser never renders them inline.
 */
export async function uploadMediaBuffer(
  buffer: Buffer,
  opts: { userId: string; mimeType: string; filename?: string; strict?: boolean }
): Promise<UploadResult | null> {
  try {
    let mime = baseMime(opts.mimeType)
    if (!isAllowedMime(mime)) {
      if (opts.strict) {
        console.error('[media-storage] rejected MIME type:', mime)
        return null
      }
      mime = 'application/octet-stream'
    }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.userId)) return null

    await ensureBucket()
    const db = supabaseAdmin()

    const ext = ALLOWED_MIME[mime] || 'bin'
    const path = `${opts.userId}/${randomUUID()}.${ext}`

    const { error } = await db.storage.from(BUCKET).upload(path, buffer, {
      contentType: mime,
      upsert: false,
    })
    if (error) {
      console.error('[media-storage] upload failed:', error.message)
      return null
    }

    const { data: pub } = db.storage.from(BUCKET).getPublicUrl(path)
    return { url: pub.publicUrl, path, mimeType: mime }
  } catch (err) {
    console.error('[media-storage] uploadMediaBuffer error:', err instanceof Error ? err.message : err)
    return null
  }
}

// ── Files sent straight to storage ──────────────────────────────────────────
// The host refuses request bodies over about 6 MB, so the browser puts the file into a
// private bucket with a one-time URL (valid for two hours). The server then checks it
// and moves it to the public bucket, or deletes it: nothing unchecked is ever public.
const INCOMING = 'wa-incoming'
const INCOMING_MAX_MS = 3 * 60 * 60 * 1000
/** Files of one account that were uploaded and not finished yet. */
const MAX_INCOMING_BYTES = 200 * 1024 * 1024
export const isUploadId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}\.[a-z0-9]{2,8}$/.test(v)

let incomingEnsured = false
async function ensureIncoming(): Promise<void> {
  if (incomingEnsured) return
  const db = supabaseAdmin()
  const { data } = await db.storage.getBucket(INCOMING)
  if (!data) await db.storage.createBucket(INCOMING, { public: false, fileSizeLimit: '50MB' })
  incomingEnsured = true
}

/** One-time URL for a file of this type; 'busy' while too much is on its way, null when storage does not answer. */
export async function startMediaUpload(userId: string, mimeType: string): Promise<{ uploadId: string; url: string } | 'busy' | null> {
  await ensureIncoming()
  const store = supabaseAdmin().storage.from(INCOMING)
  const { data: waiting } = await store.list(userId, { limit: 1000 })
  const old = (o: { created_at?: string | null }) => !!o.created_at && Date.now() - Date.parse(o.created_at) > INCOMING_MAX_MS
  const stale = (waiting || []).filter(old).map(o => `${userId}/${o.name}`)
  if (stale.length) await store.remove(stale)
  if ((waiting || []).filter(o => !old(o)).reduce((n, o) => n + (Number(o.metadata?.size) || 0), 0) > MAX_INCOMING_BYTES) return 'busy'
  const uploadId = `${randomUUID()}.${ALLOWED_MIME[baseMime(mimeType)]}`
  const { data, error } = await store.createSignedUploadUrl(`${userId}/${uploadId}`)
  if (error || !data) { console.error('[media-storage] signed upload failed:', error?.message); return null }
  return { uploadId, url: data.signedUrl }
}

/** Checks an uploaded file (size, type and content are those of the stored object) and makes it public. */
export async function finishMediaUpload(userId: string, uploadId: string): Promise<(UploadResult & { size: number }) | { error: 'upload_missing' | 'file_too_large' | 'file_mismatch' | 'upload_failed' }> {
  const path = `${userId}/${uploadId}`
  const db = supabaseAdmin()
  const store = db.storage.from(INCOMING)
  const { data: signed } = await store.createSignedUrl(path, 60)
  const r = signed?.signedUrl ? await fetch(signed.signedUrl, { headers: { Range: 'bytes=0-8191' } }) : null
  if (!r?.ok || !r.body) return { error: 'upload_missing' }
  const reader = r.body.getReader()
  const chunks: Uint8Array[] = []
  for (let n = 0; n < 8192;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    n += value.length
  }
  await reader.cancel().catch(() => {})
  const size = Number(r.headers.get('content-range')?.split('/')[1] || r.headers.get('content-length')) || 0
  const mime = baseMime(r.headers.get('content-type'))
  const refused = !size ? 'upload_missing' : !isAllowedMime(mime) || ALLOWED_MIME[mime] !== uploadId.split('.')[1] || !contentMatchesMime(Buffer.concat(chunks).subarray(0, 8192), mime) ? 'file_mismatch'
    : size > maxBytesForMime(mime) ? 'file_too_large' : null
  if (refused) { await store.remove([path]); return { error: refused } }

  await ensureBucket()
  const { error } = await store.move(path, path, { destinationBucket: BUCKET })
  if (!error) return { url: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, path, mimeType: mime, size }
  // A storage server that cannot move between buckets: through this server instead.
  console.warn('[media-storage] move failed, copying instead:', error.message)
  const { data: blob } = await store.download(path)
  const up = blob ? await uploadMediaBuffer(Buffer.from(await blob.arrayBuffer()), { userId, mimeType: mime, strict: true }) : null
  await store.remove([path])
  return up ? { ...up, size } : { error: 'upload_failed' }
}

/** Bucket and path behind one of our public media URLs; null for any other address. */
export function storedMedia(url: unknown): { bucket: string; path: string } | null {
  const path = typeof url === 'string' && url.startsWith('http') ? url.match(/\/object\/public\/wa-media\/([A-Za-z0-9/._-]+)(?:\?[^/]*)?$/)?.[1] : null
  return path && !path.includes('..') ? { bucket: BUCKET, path } : null
}

/** Decode a `data:<mime>;base64,<payload>` URL. Returns null if it is not one. */
export function parseDataUrl(raw: unknown): { mimeType: string; buffer: Buffer } | null {
  if (typeof raw !== 'string' || !raw.startsWith('data:')) return null
  const comma = raw.indexOf(',')
  if (comma < 0) return null
  const meta = raw.slice(5, comma)
  if (!/;base64$/i.test(meta)) return null
  const mimeType = meta.replace(/;base64$/i, '') || 'application/octet-stream'
  try {
    return { mimeType, buffer: Buffer.from(raw.slice(comma + 1), 'base64') }
  } catch { return null }
}

/** Map a Meta/WhatsApp mime type to our messages.type enum value. */
export function mimeToMessageType(mimeType: string, isPtt?: boolean): string {
  if (isPtt) return 'ptt'
  if (mimeType.startsWith('image/')) return mimeType.includes('webp') ? 'sticker' : 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.startsWith('audio/')) return 'audio'
  return 'document'
}
