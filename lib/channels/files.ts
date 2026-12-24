// Files of channel messages. The message is stored first; its files are then
// copied to our storage (the links of the channels expire). What did not arrive
// in the time the webhook had stays in `channel_file_jobs` (migration 554) and is
// fetched by POST /api/channels/files, started at once and every minute.
// Server-side only.
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { sanitizeDisplayFilename, uploadMediaBuffer } from '@/lib/media-storage'
import { safeFetch } from '@/lib/security'
import { withTimeout } from '@/lib/raw-body'
import { kickCronRoute } from '@/lib/cron-kick'
import { storedType, type InboundMessage } from './core'
import { attachmentKind, type StoredAttachment } from './email-attachments'
import { TELEGRAM_MAX_BYTES, tgDownload } from './providers/telegram'
import { secretOf, type ChannelAccount, type DB } from './server'

/** A file still to fetch, as the channel described it. */
export type WaitingFile = Pick<InboundMessage['attachments'][number], 'type' | 'url' | 'fileId' | 'filename' | 'mime' | 'size'>
export interface SkippedFile { filename: string | null; reason: string }
export interface FilesResult { stored: StoredAttachment[]; skipped: SkippedFile[]; waiting: WaitingFile[] }

const MAX_BYTES = 16 * 1024 * 1024
/** Tries after the one of the webhook: 1, 2, 4, 8 and 16 minutes apart. */
const MAX_TRIES = 5
const EXT_MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg', pdf: 'application/pdf' }

type Fetched = { file: StoredAttachment } | { reason: 'too_large' | 'download'; retry: boolean }
const NOT_THERE: Fetched = { reason: 'download', retry: false }
const LATER: Fetched = { reason: 'download', retry: true }

/** Copies one file to our storage. */
async function fetchFile(acc: ChannelAccount, a: WaitingFile, timeoutMs: number): Promise<Fetched> {
  const max = acc.channel === 'telegram' ? TELEGRAM_MAX_BYTES : MAX_BYTES
  if (a.size && a.size > max) return { reason: 'too_large', retry: false }
  try {
    let buffer: Buffer
    let mime = a.mime || ''
    if (a.fileId && acc.channel === 'telegram') {
      const token = secretOf(acc, 'bot_token')
      if (!token) return NOT_THERE
      const f = await tgDownload(token, a.fileId, timeoutMs)
      buffer = f.buffer
      mime = mime || EXT_MIME[f.path.split('.').pop()?.toLowerCase() || ''] || ''
    } else if (a.url && acc.provider === 'twilio') {
      const r = await axios.get(a.url, { auth: { username: String(acc.config.account_sid || ''), password: secretOf(acc, 'auth_token') || '' }, responseType: 'arraybuffer', timeout: timeoutMs, maxContentLength: max, maxRedirects: 3 })
      buffer = Buffer.from(r.data)
      mime = mime || String(r.headers['content-type'] || '')
    } else if (a.url) {
      const r = await safeFetch(a.url, { timeoutMs, maxBytes: max, httpsOnly: true })
      if (r.status < 200 || r.status >= 300) return { reason: 'download', retry: r.status >= 500 || r.status === 429 }
      buffer = r.body
      mime = mime || r.headers.get('content-type') || ''
    } else return NOT_THERE
    if (!buffer.length) return NOT_THERE
    const up = await uploadMediaBuffer(buffer, { userId: acc.user_id, mimeType: mime || 'application/octet-stream', filename: a.filename })
    return up ? { file: { url: up.url, mime: up.mimeType, filename: a.filename ? sanitizeDisplayFilename(a.filename) : null, size: buffer.length } } : LATER
  } catch (e) {
    const text = String((e as { response?: { data?: { description?: string } } })?.response?.data?.description || (e as Error)?.message || e)
    if (/too large|too big|maxContentLength/i.test(text)) return { reason: 'too_large', retry: false }
    const status = (e as { response?: { status?: number } })?.response?.status
    console.error(`[channels] media hosting failed (${acc.channel}):`, text.replace(/bot\d+:[\w-]+/g, 'bot***').slice(0, 200))
    return { reason: 'download', retry: !status || status >= 500 || status === 429 }
  }
}

/** All at once; a file that is not there after `ms` is tried again later. */
export async function fetchFiles(acc: ChannelAccount, files: WaitingFile[], ms: number): Promise<FilesResult> {
  const out: FilesResult = { stored: [], skipped: [], waiting: [] }
  const got = await Promise.all(files.map(async f => ({ f, r: await withTimeout(fetchFile(acc, f, ms), ms, LATER) })))
  for (const { f, r } of got) {
    if ('file' in r) out.stored.push(r.file)
    else if (r.retry) out.waiting.push(f)
    else out.skipped.push({ filename: f.filename || null, reason: r.reason })
  }
  return out
}

/** Writes the outcome on the stored message: its first file is also media_url, and gives the message its type. */
export async function saveFiles(db: DB, messageId: string, r: FilesResult): Promise<{ url: string | null; mime: string | null; filename: string | null; type: string } | null> {
  const { data, error } = await db.from('messages').select('type, media_url, media_mime_type, media_filename, meta').eq('id', messageId).maybeSingle()
  if (error) throw error
  if (!data) return null
  // `updated_at` brings the row to the open inboxes again (GET /api/inbox/updates).
  const { files_pending: _, ...meta } = (data.meta || {}) as Record<string, unknown>
  const attachments = [...(Array.isArray(meta.attachments) ? meta.attachments : []), ...r.stored]
  const skipped = [...(Array.isArray(meta.attachments_skipped) ? meta.attachments_skipped : []), ...r.skipped]
  const first = !data.media_url ? r.stored[0] : undefined
  const row = {
    ...(first ? { type: storedType(attachmentKind(first.mime) === 'image' && data.type === 'sticker' ? 'sticker' : attachmentKind(first.mime)), media_url: first.url, media_mime_type: first.mime, media_filename: first.filename } : {}),
    meta: {
      ...meta,
      ...(attachments.length ? { attachments } : {}),
      ...(skipped.length ? { attachments_skipped: skipped.slice(0, 25) } : {}),
      ...(r.waiting.length ? { files_pending: r.waiting.length } : {}),
      updated_at: new Date().toISOString(),
    },
  }
  const { error: saveError } = await db.from('messages').update(row).eq('id', messageId)
  if (saveError) throw saveError
  return { url: first?.url || data.media_url, mime: first?.mime || data.media_mime_type, filename: first ? first.filename : data.media_filename, type: String(row.type || data.type) }
}

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString()

/** Written before the webhook starts fetching: when it is stopped half way, the files are fetched two minutes later. */
export async function queueFiles(db: DB, acc: ChannelAccount, messageId: string, files: WaitingFile[]): Promise<boolean> {
  const { error } = await db.from('channel_file_jobs').insert({ message_id: messageId, user_id: acc.user_id, channel_account_id: acc.id, files: files.map(plain), attempts: 0, run_at: minutes(2) })
  if (error) console.error('[channels] file job not saved:', error.message)
  return !error
}
const plain = ({ type, url, fileId, filename, mime, size }: WaitingFile): WaitingFile => ({ type, url, fileId, filename, mime, size })

/** After the webhook's own try: nothing left → the job goes, else it starts now. */
export async function settleFiles(db: DB, messageId: string, waiting: WaitingFile[]): Promise<void> {
  if (!waiting.length) { await db.from('channel_file_jobs').delete().eq('message_id', messageId); return }
  await db.from('channel_file_jobs').update({ files: waiting.map(plain), run_at: new Date().toISOString() }).eq('message_id', messageId)
  await kickCronRoute('/api/channels/files', {}, 700)
}

interface Job { message_id: string; user_id: string; channel_account_id: string; files: WaitingFile[]; attempts: number; run_at: string }

/** Due jobs, three at a time, until the time is used up. */
export async function runFileJobs(budgetMs: number): Promise<{ jobs: number; stored: number; skipped: number; later: number }> {
  const db = supabaseAdmin()
  const deadline = Date.now() + budgetMs
  const total = { jobs: 0, stored: 0, skipped: 0, later: 0 }
  const { data, error } = await db.from('channel_file_jobs').select('*').lte('run_at', new Date().toISOString()).order('run_at').limit(60)
  if (error) throw error
  const due = (data || []) as Job[]
  const lane = async () => {
    for (let job = due.shift(); job && deadline - Date.now() > 4000; job = due.shift()) {
      try { await runJob(db, job, deadline, total) } catch (e) { console.error('[channels] file job failed:', (e as Error)?.message) }
    }
  }
  await Promise.all([lane(), lane(), lane()])
  return total
}

async function runJob(db: DB, job: Job, deadline: number, total: { jobs: number; stored: number; skipped: number; later: number }): Promise<void> {
  const attempts = job.attempts + 1
  // One run takes it; when that run is stopped, the job is due again.
  const { data: mine } = await db.from('channel_file_jobs').update({ attempts, run_at: minutes(2 ** job.attempts + 1) }).eq('message_id', job.message_id).eq('run_at', job.run_at).select('message_id')
  if (!mine?.length) return
  const { data: acc, error } = await db.from('channel_accounts').select('*').eq('id', job.channel_account_id).maybeSingle()
  if (error || !acc) return
  total.jobs++
  const r = await fetchFiles(acc as ChannelAccount, job.files, Math.min(20_000, deadline - Date.now() - 1500))
  if (attempts >= MAX_TRIES) {
    r.skipped.push(...r.waiting.map(f => ({ filename: f.filename || null, reason: 'download' })))
    r.waiting = []
  }
  total.stored += r.stored.length; total.skipped += r.skipped.length; total.later += r.waiting.length
  const saved = await saveFiles(db, job.message_id, r)
  if (saved && r.waiting.length) await db.from('channel_file_jobs').update({ files: r.waiting.map(plain) }).eq('message_id', job.message_id)
  else await db.from('channel_file_jobs').delete().eq('message_id', job.message_id)
  // Customer files library: the first file of the message, when it came just now.
  if (saved?.url && r.stored[0]?.url === saved.url) {
    const { data: m } = await db.from('messages').select('contact_id, direction').eq('id', job.message_id).maybeSingle()
    if (m?.contact_id && m.direction === 'inbound') await (await import('@/lib/crm-support/files')).recordChatMedia({ ownerId: job.user_id, contactId: m.contact_id, messageId: job.message_id, url: saved.url, mimeType: saved.mime, filename: saved.filename })
  }
}
