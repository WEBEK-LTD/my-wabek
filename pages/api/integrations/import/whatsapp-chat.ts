import { randomUUID } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanLimit, logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { importAuth } from '@/lib/integrations/import-server'
import { normalizePhone, phoneProblem, storedForms } from '@/lib/integrations/util'
import { MAX_CHAT_MESSAGES, MAX_CHAT_NOTES, chatToNotes, planChat, type ChatMessage, type ChatNote, type EarlierNote } from '@/lib/integrations/importers/whatsapp-chat'
import type { NoteBefore } from '@/lib/integrations/importers/rollback'
import { accountCountryCode } from '@/lib/country-code'
import { linkImportToProject } from '@/lib/migration/server'
import { CUSTOMER_NOT_OPEN, newContactFields, recordAccess, recordVisible } from '@/lib/governance/scope'
import messages from '@/locales/dashboard/whitelabel-migrate/importers'
import { newContact } from '@/lib/outgoing-webhooks'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } }, maxDuration: 26 }

const LANGS = ['en', 'ar', 'fr', 'tr'] as const

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return []
  const out: ChatMessage[] = []
  for (const m of raw.slice(-MAX_CHAT_MESSAGES)) {
    const at = typeof m?.at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(m.at) ? m.at : null
    const author = typeof m?.author === 'string' ? m.author.trim().slice(0, 120) : ''
    const text = typeof m?.text === 'string' ? m.text.slice(0, 4000) : ''
    if (at && author) out.push({ at, author, text })
  }
  return out.sort((a, b) => a.at.localeCompare(b.at))
}

/** Notes made in the browser: one or more per chat day, the date of the day in the first line. */
function cleanNotes(raw: unknown): ChatNote[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(-MAX_CHAT_NOTES).flatMap(n => {
    const at = Date.parse(String(n?.at))
    const body = typeof n?.body === 'string' ? n.body.trim().slice(0, 5000) : ''
    return body && Number.isFinite(at) ? [{ at: new Date(at).toISOString(), body }] : []
  }).sort((a, b) => a.at.localeCompare(b.at))
}

/** The notes earlier chat imports made on this contact and that are still there. */
async function earlierNotes(db: ReturnType<typeof supabaseAdmin>, userId: string, contactId: string): Promise<EarlierNote[]> {
  const out: EarlierNote[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('contact_import_items')
      .select('id, crm_notes!inner(id, body, created_at, author_id, edited_at), contact_import_jobs!inner(source)')
      .eq('user_id', userId).eq('contact_id', contactId).eq('action', 'note').eq('contact_import_jobs.source', 'whatsapp_chat')
      .order('id').range(from, from + 999)
    if (error) throw error
    for (const r of data || []) {
      const n = r.crm_notes as unknown as { id: string; body: string; created_at: string; author_id: string | null; edited_at: string | null }
      out.push({ id: n.id, item: r.id, body: n.body, created_at: n.created_at, author_id: n.author_id, edited: !!n.edited_at })
    }
    if (!data || data.length < 1000) return out
  }
}

// POST /api/integrations/import/whatsapp-chat — a WhatsApp Business app chat export
// (parsed in the browser by lib/integrations/importers/whatsapp-chat.ts) into one
// contact's timeline notes (one note per chat day; a day that is already there is not added twice).
//   { notes: [{ at, body }], messages: <how many>, customer, phone, name?, tag?, lang?, file_name?, dry_run?, project_id? }
//   Older pages send messages: [{ at, author, text }] and tz_offset instead of notes.
//   → { contact, contact_name, notes, replaced, unchanged, first, last, job_id?, contact_id? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const dryRun = req.body?.dry_run === true
  const user = await importAuth(req, res, db, !dryRun)
  if (!user) return
  let notes = cleanNotes(req.body?.notes)
  let total = Math.max(0, Math.round(Number(req.body?.messages)) || 0)
  if (!notes.length && Array.isArray(req.body?.messages)) {
    const msgs = cleanMessages(req.body.messages)
    total = msgs.length
    const offset = Math.max(-840, Math.min(840, Math.round(Number(req.body?.tz_offset) || 0)))
    const lang = (LANGS as readonly string[]).includes(String(req.body?.lang)) ? (String(req.body.lang) as (typeof LANGS)[number]) : 'en'
    notes = chatToNotes(msgs, { offsetMin: offset, heading: d => (messages[lang]?.chat_note_heading || messages.en.chat_note_heading).replace('{date}', d) })
  }
  if (!notes.length) return res.status(400).json({ error: 'The chat has no messages', code: 'empty_chat' })
  const typed = str(req.body?.phone, 30)
  const cc = phoneProblem(typed) === 'local_phone' ? await accountCountryCode(db, user.userId) : ''
  if (phoneProblem(typed, cc)) return res.status(400).json({ error: 'Enter the customer’s WhatsApp number in international format', code: 'invalid_phone' })
  const phone = normalizePhone(typed, cc)
  const name = str(req.body?.name, 120) || str(req.body?.customer, 120)
  const tag = str(req.body?.tag, 50)
  let jobId: string | null = null
  let inserted = 0
  const counts = { created_count: 0, updated_count: 0 }
  try {
    const { data: same, error: findErr } = await db.from('contacts').select('id, phone, name, email, tags, variables').eq('user_id', user.userId).in('phone', storedForms(phone))
    if (findErr) throw findErr
    const found = (same || []).find(c => c.phone === phone) || (same || [])[0]
    const access = await recordAccess(user)
    if (found && !(await recordVisible(access, 'contact', found.id))) return res.status(400).json(CUSTOMER_NOT_OPEN)
    const plan = planChat(notes, found ? await earlierNotes(db, user.userId, found.id) : [])
    const summary = {
      contact: found ? 'existing' : 'new', contact_name: found?.name || name || null, messages: total,
      notes: plan.add.length, replaced: plan.replaced, unchanged: plan.unchanged, first: notes[0].at, last: notes[notes.length - 1].at,
    }
    if (dryRun) return res.status(200).json({ dry_run: true, ...summary })
    if (!found) {
      const limit = await checkPlanLimit(user.userId, 'contacts')
      if (!limit.allowed) return res.status(403).json({ error: 'Your plan’s contact limit is reached', code: 'contact_limit' })
    }

    // The import is noted down first, so that one that is cut off can still be rolled back.
    const { data: job, error: jobErr } = await db.from('contact_import_jobs').insert({
      user_id: user.userId, source: 'whatsapp_chat', file_name: str(req.body?.file_name, 200) || null, status: 'running', mapping: {}, strategy: 'merge',
      total_rows: total, created_by: user.actualUserId || null,
    }).select('id').single()
    if (jobErr) throw jobErr
    jobId = job.id as string
    const item = { job_id: jobId, user_id: user.userId }
    const record = async (rows: Record<string, unknown>[]) => {
      const { error } = await db.from('contact_import_items').insert(rows)
      if (error) throw error
    }

    let contactId = found?.id as string | undefined
    if (!found) {
      const { data, error } = await db.from('contacts').insert({
        user_id: user.userId, phone, name: name || null, tags: tag ? [tag] : [], variables: {}, ...newContactFields(access), source: 'import', source_detail: { from: 'whatsapp_chat', job_id: jobId },
      }).select('id').single()
      if (error) throw error
      contactId = data.id as string
      await record([{ ...item, contact_id: contactId, action: 'created', before: null }])
      counts.created_count = 1
      await newContact(user.userId, { id: contactId, phone, name, tags: tag ? [tag] : [] }, 'import')
    } else if (tag && !(found.tags || []).includes(tag)) {
      const tags = [...(found.tags || []), tag]
      // An "updated" item restores name / email / tags / variables: keep the ones we did not touch.
      await record([{ ...item, contact_id: contactId, action: 'updated', before: { name: found.name, email: found.email ?? null, tags: found.tags || [], variables: found.variables ?? {}, set: { tags } } }])
      const { error } = await db.from('contacts').update({ tags, updated_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', user.userId)
      if (error) throw error
      counts.updated_count = 1
    }
    for (let i = 0; i < plan.add.length; i += 100) {
      const chunk = plan.add.slice(i, i + 100).map(n => ({ ...n, id: randomUUID() }))
      const { error } = await db.from('crm_notes').insert(chunk.map(n => ({ id: n.id, user_id: user.userId, contact_id: contactId, author_id: user.actualUserId || user.userId, body: n.body, created_at: n.at })))
      if (error) throw error
      await record(chunk.map(n => ({
        ...item, contact_id: contactId, note_id: n.id, action: 'note',
        before: n.replaces.length ? { replaced: n.replaces.map(o => ({ item: o.item, body: o.body, created_at: o.created_at, author_id: o.author_id })) } satisfies NoteBefore : null,
      })))
      inserted += chunk.length
      const old = chunk.flatMap(n => n.replaces.map(o => o.id))
      for (let k = 0; k < old.length; k += 200) {
        const { error: delErr } = await db.from('crm_notes').delete().eq('user_id', user.userId).in('id', old.slice(k, k + 200))
        if (delErr) throw delErr
      }
    }
    await db.from('contact_import_jobs').update({ status: 'done', ...counts, notes_count: inserted, finished_at: new Date().toISOString() }).eq('id', jobId)
    if (req.body?.project_id) await linkImportToProject(db, user.userId, String(req.body.project_id), jobId, 'whatsapp_chat', inserted)
    await logAction({ userId: user.actualUserId || user.userId, action: 'whatsapp_chat_imported', resource: 'contacts', details: { contact_id: contactId, notes: inserted, replaced: plan.replaced } })
    return res.status(200).json({ job_id: jobId, contact_id: contactId, ...summary })
  } catch (e) {
    if (jobId) await db.from('contact_import_jobs').update({ status: 'failed', ...counts, notes_count: inserted, error: String((e as Error)?.message || e).slice(0, 300), finished_at: new Date().toISOString() }).eq('id', jobId)
    return sendError(res, e, 'import.whatsapp_chat')
  }
}
