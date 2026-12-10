// Customer file library (roadmap #79) — server side.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { contentMatchesMime } from '../media-storage'
import { getUserPlan } from '../middleware'
import { categoryForMime, cleanFileName } from './file-types'
import { planAllows, planLimit } from './server'

/** Magic-byte check for library uploads (media-storage rules + HEIC / CSV). */
export function fileContentOk(buf: Buffer, mime: string): boolean {
  if (mime === 'image/heic') return buf.length > 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp'
  if (mime === 'text/csv') return contentMatchesMime(buf, 'text/plain')
  return contentMatchesMime(buf, mime)
}

/** Bytes an account stores in crm-files (0 when the table / function is missing). */
export async function storageUsedBytes(ownerId: string): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('contact_files_usage', { p_owner: ownerId })
  if (!error) return Number(data) || 0
  if (!isMissingDbObject(error)) console.error('[crm-files] usage failed:', error.message)
  // Fallback: sum in code (function not deployed yet).
  const { data: rows } = await db.from('contact_files').select('size_bytes').eq('user_id', ownerId).not('storage_path', 'is', null).limit(10000)
  return (rows || []).reduce((s, r: { size_bytes: number | null }) => s + (Number(r.size_bytes) || 0), 0)
}

/** Storage allowance and use of an account (limitMb -1 = unlimited). */
export async function storageQuota(ownerId: string, plan: Record<string, unknown> | null): Promise<{ usedBytes: number; limitMb: number }> {
  return { usedBytes: await storageUsedBytes(ownerId), limitMb: planLimit(plan, 'max_file_storage_mb') }
}

/**
 * Link a media file received in chat to the contact's file library.
 * Best-effort: never throws; skipped when the plan has no file library or the
 * account turned the option off. A redelivered message is ignored (unique
 * message_id).
 */
export async function recordChatMedia(p: {
  ownerId: string; contactId: string; messageId: string; url: string; mimeType: string | null; filename: string | null
}): Promise<void> {
  try {
    if (!p.ownerId || !p.contactId || !p.messageId || !p.url || !/^https:\/\//i.test(p.url)) return
    const plan = await getUserPlan(p.ownerId)
    if (!planAllows(plan, 'allow_contact_files')) return
    const db = supabaseAdmin()
    const { data: settings, error: sErr } = await db.from('helpdesk_settings').select('files_save_chat_media').eq('user_id', p.ownerId).maybeSingle()
    if (sErr && !isMissingDbObject(sErr)) return
    if (settings && (settings as { files_save_chat_media?: boolean }).files_save_chat_media === false) return
    const mime = (p.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase()
    // Voice notes and stickers are conversation noise, not customer documents.
    if (mime.startsWith('audio/') || mime === 'image/webp') return
    const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin'
    const { error } = await db.from('contact_files').insert({
      user_id: p.ownerId,
      contact_id: p.contactId,
      name: cleanFileName(p.filename, `whatsapp-${new Date().toISOString().slice(0, 10)}.${ext}`),
      mime_type: mime,
      size_bytes: 0,
      category: categoryForMime(mime),
      source: 'chat',
      external_url: p.url,
      message_id: p.messageId,
    })
    if (error && error.code !== '23505' && !isMissingDbObject(error)) console.error('[crm-files] chat media link failed:', error.message)
  } catch (e) {
    console.error('[crm-files] recordChatMedia error:', e instanceof Error ? e.message : e)
  }
}

/** API shape of a contact_files row (storage paths stay server-side). */
export function fileOut(r: Record<string, unknown>) {
  const { storage_path, external_url, ...rest } = r
  return { ...rest, has_preview: !!(storage_path || external_url) }
}
