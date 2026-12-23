import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanLimit, logAction } from '@/lib/middleware'
import { sendError, str } from '@/lib/integrations/api'
import { importAuth } from '@/lib/integrations/import-server'
import { normalizePhone } from '@/lib/integrations/util'
import { MAX_CHAT_MESSAGES, chatToNotes, type ChatMessage } from '@/lib/integrations/importers/whatsapp-chat'
import { linkImportToProject } from '@/lib/migration/server'
import { CUSTOMER_NOT_OPEN, newContactFields, recordAccess, recordVisible } from '@/lib/governance/scope'
import messages from '@/locales/dashboard/whitelabel-migrate/importers'
import { newContact } from '@/lib/outgoing-webhooks'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } } }

const LANGS = ['en', 'ar', 'fr', 'tr'] as const

function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return []
  const out: ChatMessage[] = []
  for (const m of raw.slice(0, MAX_CHAT_MESSAGES)) {
    const at = typeof m?.at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(m.at) ? m.at : null
    const author = typeof m?.author === 'string' ? m.author.trim().slice(0, 120) : ''
    const text = typeof m?.text === 'string' ? m.text.slice(0, 4000) : ''
    if (at && author) out.push({ at, author, text })
  }
  return out.sort((a, b) => a.at.localeCompare(b.at))
}

// POST /api/integrations/import/whatsapp-chat — a WhatsApp Business app chat export
// (parsed in the browser by lib/integrations/importers/whatsapp-chat.ts) into one
// contact's timeline notes (one note per chat day).
//   { messages: [{ at, author, text }], customer, phone, name?, tz_offset, tag?, lang?, file_name?, dry_run?, project_id? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const dryRun = req.body?.dry_run === true
  const user = await importAuth(req, res, db, !dryRun)
  if (!user) return
  const msgs = cleanMessages(req.body?.messages)
  if (!msgs.length) return res.status(400).json({ error: 'The chat has no messages', code: 'empty_chat' })
  const phone = normalizePhone(str(req.body?.phone, 30))
  if (!phone) return res.status(400).json({ error: 'Enter the customer’s WhatsApp number in international format', code: 'invalid_phone' })
  const name = str(req.body?.name, 120) || str(req.body?.customer, 120)
  const tag = str(req.body?.tag, 50)
  const offset = Math.max(-840, Math.min(840, Math.round(Number(req.body?.tz_offset) || 0)))
  const lang = (LANGS as readonly string[]).includes(String(req.body?.lang)) ? (String(req.body.lang) as (typeof LANGS)[number]) : 'en'
  const heading = (messages[lang] as Record<string, string> | undefined)?.chat_note_heading || messages.en.chat_note_heading
  const notes = chatToNotes(msgs, { offsetMin: offset, heading: d => heading.replace('{date}', d) })
  try {
    const { data: found, error: findErr } = await db.from('contacts').select('id, name, tags').eq('user_id', user.userId).eq('phone', phone).maybeSingle()
    if (findErr) throw findErr
    const access = await recordAccess(user)
    if (found && !(await recordVisible(access, 'contact', found.id))) return res.status(400).json(CUSTOMER_NOT_OPEN)
    const summary = { contact: found ? 'existing' : 'new', contact_name: found?.name || name || null, messages: msgs.length, notes: notes.length, first: msgs[0].at, last: msgs[msgs.length - 1].at }
    if (dryRun) return res.status(200).json({ dry_run: true, ...summary })

    let contactId = found?.id as string | undefined
    let action: 'created' | 'updated' | null = null
    let before: unknown = null
    if (!contactId) {
      const limit = await checkPlanLimit(user.userId, 'contacts')
      if (!limit.allowed) return res.status(403).json({ error: 'Your plan’s contact limit is reached', code: 'contact_limit' })
      const { data, error } = await db.from('contacts').insert({ user_id: user.userId, phone, name: name || null, tags: tag ? [tag] : [], variables: {}, ...newContactFields(access), source: 'import' }).select('id').single()
      if (error) throw error
      contactId = data.id as string
      action = 'created'
      await newContact(user.userId, { id: contactId, phone, name, tags: tag ? [tag] : [] }, 'import')
    } else if (tag && !(found!.tags || []).includes(tag)) {
      before = { name: found!.name, tags: found!.tags || [] }
      await db.from('contacts').update({ tags: [...(found!.tags || []), tag], updated_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', user.userId)
      action = 'updated'
    }
    const { data: job, error: jobErr } = await db.from('contact_import_jobs').insert({
      user_id: user.userId, source: 'whatsapp_chat', file_name: str(req.body?.file_name, 200) || null, status: 'running', mapping: {}, strategy: 'merge',
      total_rows: msgs.length, created_by: user.actualUserId || null,
    }).select('id').single()
    if (jobErr) throw jobErr
    const items: Record<string, unknown>[] = []
    if (action) {
      // An "updated" item restores name / email / tags / variables: keep the ones we did not touch.
      if (action === 'updated') {
        const { data: full } = await db.from('contacts').select('name, email, variables').eq('id', contactId).maybeSingle()
        before = { ...(before as object), email: full?.email ?? null, variables: full?.variables ?? {}, set: { tags: [...(found!.tags || []), tag] } }
      }
      items.push({ job_id: job.id, user_id: user.userId, contact_id: contactId, action, before })
    }
    let inserted = 0
    for (let i = 0; i < notes.length; i += 100) {
      const chunk = notes.slice(i, i + 100).map(n => ({ user_id: user.userId, contact_id: contactId, author_id: user.actualUserId || user.userId, body: n.body, created_at: n.at }))
      const { data, error } = await db.from('crm_notes').insert(chunk).select('id')
      if (error) throw error
      inserted += (data || []).length
      for (const r of data || []) items.push({ job_id: job.id, user_id: user.userId, contact_id: contactId, note_id: r.id, action: 'note' })
    }
    for (let i = 0; i < items.length; i += 500) {
      const { error } = await db.from('contact_import_items').insert(items.slice(i, i + 500))
      if (error) throw error
    }
    await db.from('contact_import_jobs').update({
      status: 'done', created_count: action === 'created' ? 1 : 0, updated_count: action === 'updated' ? 1 : 0, notes_count: inserted, finished_at: new Date().toISOString(),
    }).eq('id', job.id)
    if (req.body?.project_id) await linkImportToProject(db, user.userId, String(req.body.project_id), job.id, 'whatsapp_chat', inserted)
    await logAction({ userId: user.actualUserId || user.userId, action: 'whatsapp_chat_imported', resource: 'contacts', details: { contact_id: contactId, notes: inserted } })
    return res.status(200).json({ job_id: job.id, contact_id: contactId, ...summary, notes: inserted })
  } catch (e) {
    return sendError(res, e, 'import.whatsapp_chat')
  }
}
