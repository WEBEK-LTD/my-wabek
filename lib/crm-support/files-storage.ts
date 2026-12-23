// Private storage for the customer file library (bucket "crm-files",
// migration 164). Objects are never public: the API hands out 60-second
// signed URLs. Paths: <ownerId>/<contactId>/<uuid>.<ext>.
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '../supabase'

export const FILES_BUCKET = 'crm-files'
let ensured = false

async function ensureFilesBucket(): Promise<void> {
  if (ensured) return
  try {
    const db = supabaseAdmin()
    const { data } = await db.storage.listBuckets()
    if (!data?.some(b => b.name === FILES_BUCKET)) {
      await db.storage.createBucket(FILES_BUCKET, { public: false, fileSizeLimit: '25MB' })
    }
    ensured = true
  } catch (e) {
    console.error('[crm-files] ensure bucket failed:', e instanceof Error ? e.message : e)
  }
}

/** Upload bytes; returns the object path or null. */
export async function uploadPrivateFile(buffer: Buffer | Uint8Array, opts: { ownerId: string; contactId: string; mimeType: string; ext: string }): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(opts.ownerId) || !/^[0-9a-f-]{36}$/i.test(opts.contactId)) return null
  await ensureFilesBucket()
  const path = `${opts.ownerId}/${opts.contactId}/${randomUUID()}.${opts.ext.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'}`
  const { error } = await supabaseAdmin().storage.from(FILES_BUCKET).upload(path, buffer, { contentType: opts.mimeType, upsert: false })
  if (error) {
    console.error('[crm-files] upload failed:', error.message)
    return null
  }
  return path
}

// ── Files sent straight to storage ──────────────────────────────────────────
// A request to the site cannot carry more than about 4.5 MB of file, so the browser puts
// the file in <ownerId>/incoming/<uuid>.<ext> with a one-time URL (valid for two hours).
// The server then checks it and moves it to the contact, or deletes it.
const INCOMING_MAX_MS = 3 * 60 * 60 * 1000
const incomingPath = (ownerId: string, uploadId: string) => `${ownerId}/incoming/${uploadId}`
export const isUploadId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}\.[a-z]{2,8}$/.test(v)

export async function startUpload(ownerId: string, ext: string): Promise<{ uploadId: string; url: string } | null> {
  await ensureFilesBucket()
  const uploadId = `${randomUUID()}.${ext}`
  const { data, error } = await supabaseAdmin().storage.from(FILES_BUCKET).createSignedUploadUrl(incomingPath(ownerId, uploadId))
  if (error || !data) { console.error('[crm-files] signed upload failed:', error?.message); return null }
  return { uploadId, url: data.signedUrl }
}

/** Bytes uploaded and not yet checked. Uploads that were never finished are deleted. */
export async function incomingBytes(ownerId: string): Promise<number> {
  const { data } = await supabaseAdmin().storage.from(FILES_BUCKET).list(`${ownerId}/incoming`, { limit: 1000 })
  const old = (o: { created_at?: string | null }) => !!o.created_at && Date.now() - Date.parse(o.created_at) > INCOMING_MAX_MS
  await removePrivateFiles((data || []).filter(old).map(o => incomingPath(ownerId, o.name)))
  return (data || []).filter(o => !old(o)).reduce((n, o) => n + (Number(o.metadata?.size) || 0), 0)
}

/** Size, stored type and first bytes of an uploaded file; null when there is none. */
export async function readUpload(ownerId: string, uploadId: string): Promise<{ size: number; type: string; head: Buffer } | null> {
  const url = await signedFileUrl(incomingPath(ownerId, uploadId))
  if (!url) return null
  const r = await fetch(url, { headers: { Range: 'bytes=0-8191' } })
  if (!r.ok || !r.body) return null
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
  return { size, type: r.headers.get('content-type') || '', head: Buffer.concat(chunks).subarray(0, 8192) }
}

/** Moves a checked upload to the contact; returns its path or null. */
export async function acceptUpload(ownerId: string, uploadId: string, contactId: string): Promise<string | null> {
  const path = `${ownerId}/${contactId}/${uploadId}`
  const { error } = await supabaseAdmin().storage.from(FILES_BUCKET).move(incomingPath(ownerId, uploadId), path)
  if (error) { console.error('[crm-files] move failed:', error.message); return null }
  return path
}

export const dropUpload = (ownerId: string, uploadId: string): Promise<void> => removePrivateFiles([incomingPath(ownerId, uploadId)])

/** Short-lived signed URL; `download` sets Content-Disposition: attachment with that name. */
export async function signedFileUrl(path: string, opts: { expiresIn?: number; download?: string | null } = {}): Promise<string | null> {
  const { data, error } = await supabaseAdmin().storage.from(FILES_BUCKET)
    .createSignedUrl(path, opts.expiresIn ?? 60, opts.download ? { download: opts.download } : undefined)
  if (error || !data?.signedUrl) {
    console.error('[crm-files] sign failed:', error?.message)
    return null
  }
  return data.signedUrl
}

/** Remove objects (best-effort). */
export async function removePrivateFiles(paths: string[]): Promise<void> {
  const list = paths.filter(Boolean)
  if (!list.length) return
  const { error } = await supabaseAdmin().storage.from(FILES_BUCKET).remove(list)
  if (error) console.error('[crm-files] remove failed:', error.message)
}
