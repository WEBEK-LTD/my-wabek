// Customer file library (roadmap #79) — server side.
import type { NextApiResponse } from 'next'
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { contentMatchesMime } from '../media-storage'
import { getUserPlan } from '../middleware'
import { FILE_MIME_EXT, categoryForMime, cleanFileName, fitsQuota, isCategory } from './file-types'
import { removePrivateFiles } from './files-storage'
import { type CrmCaller, dbFail, planAllows, planLimit, str } from './server'
import { FULL_ACCESS, applyContactAccess, innerContact, outOfScope, type RecordAccess } from '@/lib/governance/scope'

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

export const FILE_COLUMNS = 'id, contact_id, name, mime_type, size_bytes, category, source, note, contract_id, message_id, uploaded_by, created_at, storage_path, external_url'
export const FILE_TYPE_ERROR = { error: 'File type not supported. Allowed: images, PDF, Word, Excel, PowerPoint, text and CSV.', code: 'file_type' }
export const FILE_CONTENT_ERROR = { error: 'File content does not match its type', code: 'file_type' }

/** Answers 404 unless the contact belongs to the account, and 403 when `bytes` more do not fit in its storage. */
export async function canStoreFile(res: NextApiResponse, caller: CrmCaller, contactId: string, bytes: number): Promise<boolean> {
  const { data: contact, error } = await supabaseAdmin().from('contacts').select('id').eq('id', contactId).eq('user_id', caller.ownerId).maybeSingle()
  if (error) { dbFail(res, 'files.contact', error); return false }
  if (!contact || await outOfScope(caller.user, 'contact', contactId)) { res.status(404).json({ error: 'Contact not found' }); return false }
  const quota = await storageQuota(caller.ownerId, caller.plan)
  if (fitsQuota(quota.usedBytes, bytes, quota.limitMb)) return true
  res.status(403).json({ error: 'Your file storage is full. Delete files or upgrade your plan.', code: 'storage_full', limit_mb: quota.limitMb, used_bytes: quota.usedBytes })
  return false
}

/** Adds a stored object to the contact's library and answers 201 { file }. */
export async function addStoredFile(res: NextApiResponse, caller: CrmCaller, f: {
  contactId: string; path: string; name: unknown; mime: string; size: number; category: unknown; note: unknown
}) {
  const { data, error } = await supabaseAdmin().from('contact_files').insert({
    user_id: caller.ownerId,
    contact_id: f.contactId,
    name: cleanFileName(f.name, `file.${FILE_MIME_EXT[f.mime]}`),
    mime_type: f.mime,
    size_bytes: f.size,
    category: isCategory(f.category) ? f.category : categoryForMime(f.mime),
    source: 'upload',
    storage_path: f.path,
    note: str(f.note, 500),
    uploaded_by: caller.actorId,
  }).select(FILE_COLUMNS).single()
  if (error) {
    await removePrivateFiles([f.path])
    return dbFail(res, 'files.insert', error)
  }
  return res.status(201).json({ file: fileOut(data as Record<string, unknown>) })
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

/**
 * Newest files of the account (or one contact). A file received in a chat belongs to that chat: with
 * `instances` (getAllowedInstances) the list has only those of chats on these numbers.
 */
export async function listFiles(ownerId: string, columns: string, opts: { contactId?: string | null; instances: string[] | null; access?: RecordAccess; limit: number }): Promise<Record<string, unknown>[]> {
  const access = opts.access || FULL_ACCESS
  const files = async (chat: string[] | null) => {
    let q = applyContactAccess(supabaseAdmin().from('contact_files').select(innerContact(chat ? `${columns}, messages!inner(instance_id)` : columns, access))
      .eq('user_id', ownerId), access).order('created_at', { ascending: false }).limit(opts.limit)
    if (opts.contactId) q = q.eq('contact_id', opts.contactId)
    if (chat) q = q.eq('source', 'chat').in('messages.instance_id', chat)
    else if (opts.instances) q = q.neq('source', 'chat')
    const { data, error } = await q
    if (error) throw error
    return ((data || []) as unknown as Record<string, unknown>[]).map(({ contacts: _c, ...f }) => f)
  }
  if (!opts.instances) return files(null)
  const [own, received] = await Promise.all([files(null), files(opts.instances)])
  return [...own, ...received.map(({ messages: _m, ...f }) => f)]
    .sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1)).slice(0, opts.limit)
}

/** The same rule for one row (needs source and message_id): may someone limited to `instances` open it? */
export async function mayOpenFile(row: { source: string; message_id: string | null }, instances: string[] | null): Promise<boolean> {
  if (!instances || row.source !== 'chat') return true
  if (!row.message_id || !instances.length) return false
  const { data, error } = await supabaseAdmin().from('messages').select('id').eq('id', row.message_id).in('instance_id', instances).maybeSingle()
  if (error) throw error
  return !!data
}

/** API shape of a contact_files row (storage paths stay server-side). */
export function fileOut(r: Record<string, unknown>) {
  const { storage_path, external_url, ...rest } = r
  return { ...rest, has_preview: !!(storage_path || external_url) }
}
