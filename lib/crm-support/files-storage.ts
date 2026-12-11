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
