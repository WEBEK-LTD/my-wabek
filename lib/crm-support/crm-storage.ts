// Private storage for CRM documents (signed contracts, customer files): the
// `crm-files` bucket is NOT public; files are served through short-lived
// signed URLs created by the API after its own access checks.
import { supabaseAdmin } from '../supabase'

export const CRM_BUCKET = 'crm-files'
let ensured = false

/** Create the private bucket when it does not exist (migration 164 also creates it). Never throws. */
export async function ensureCrmBucket(): Promise<void> {
  if (ensured) return
  try {
    const db = supabaseAdmin()
    const { data } = await db.storage.getBucket(CRM_BUCKET)
    if (!data) await db.storage.createBucket(CRM_BUCKET, { public: false, fileSizeLimit: '25MB' })
    ensured = true
  } catch (e) {
    console.error('[crm-storage] ensure bucket failed:', e instanceof Error ? e.message : e)
  }
}

/** Safe object path: "<ownerId>/<area>/<name>", no "..", no leading slash. */
export function isSafeCrmPath(path: string): boolean {
  return /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9._-]{1,120}$/i.test(path) && !path.includes('..')
}

/** Upload (or replace) an object. Returns false on failure. */
export async function uploadCrmFile(path: string, buf: Buffer | Uint8Array, mime: string, opts: { upsert?: boolean } = {}): Promise<boolean> {
  if (!isSafeCrmPath(path)) return false
  await ensureCrmBucket()
  const { error } = await supabaseAdmin().storage.from(CRM_BUCKET).upload(path, buf, { contentType: mime, upsert: opts.upsert ?? false })
  if (error) console.error('[crm-storage] upload failed:', error.message)
  return !error
}

/** Short-lived URL for one object; `download` sets the saved filename (attachment). */
export async function signedCrmUrl(path: string, seconds = 300, download?: string): Promise<string | null> {
  if (!isSafeCrmPath(path)) return null
  const { data, error } = await supabaseAdmin().storage.from(CRM_BUCKET)
    .createSignedUrl(path, Math.max(30, Math.min(seconds, 3600)), download ? { download } : undefined)
  if (error) console.error('[crm-storage] signed url failed:', error.message)
  return data?.signedUrl || null
}

/** Download an object's bytes (null when missing). */
export async function readCrmFile(path: string): Promise<Buffer | null> {
  if (!isSafeCrmPath(path)) return null
  const { data, error } = await supabaseAdmin().storage.from(CRM_BUCKET).download(path)
  if (error || !data) return null
  return Buffer.from(await data.arrayBuffer())
}

/** Delete objects (best-effort). */
export async function removeCrmFile(path: string | string[]): Promise<void> {
  const paths = (Array.isArray(path) ? path : [path]).filter(isSafeCrmPath)
  if (!paths.length) return
  const { error } = await supabaseAdmin().storage.from(CRM_BUCKET).remove(paths)
  if (error) console.error('[crm-storage] remove failed:', error.message)
}
