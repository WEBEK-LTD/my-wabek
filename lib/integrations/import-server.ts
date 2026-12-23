// Contact import — server side: gate, existing-contact lookup, commit.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '../auth'
import { checkPlanLimit } from '../middleware'
import type { Db } from './server'
import { integrationGate, planError } from './server'
import { type Candidate, type ExistingContact, type Strategy, classify, mergePatch } from './import'
import { isMissingDbObject } from '../db-compat'
import { storedForms } from './util'
import { type ContactState, type NoteBefore, type RollbackItem, batchEnd, planRollback, rollbackAllowed } from './importers/rollback'
import { govPlanOf } from '../governance/audit'
import { govSettings } from '../governance/settings'
import { newContactFields, rowInAccess, type RecordAccess } from '../governance/scope'
import { newContacts } from '../outgoing-webhooks'

/** contacts permission (edit for writes) + the plan's allow_contact_import. */
export async function importAuth(req: NextApiRequest, res: NextApiResponse, db: Db, write: boolean): Promise<JWTPayload | null> {
  const user = await requireMemberAccess(req, res, 'contacts', { write })
  if (!user) return null
  const gate = await integrationGate(user.userId, db)
  if (!gate.features.allow_contact_import) {
    res.status(403).json(planError('allow_contact_import'))
    return null
  }
  return user
}

/** Contacts with a number or an e-mail of the file. `emailsBefore`: only match e-mails of contacts made before that time. */
export async function existingFor(db: Db, userId: string, cands: Candidate[], access: RecordAccess, emailsBefore?: string): Promise<ExistingContact[]> {
  const phones = Array.from(new Set(cands.filter(c => !c.error).map(c => c.phone)))
  const emails = Array.from(new Set(cands.filter(c => !c.error && c.email).map(c => c.email)))
  const out = new Map<string, ExistingContact>()
  const sel = 'id, phone, name, email, tags, variables, owner_id, branch_id'
  const add = (r: ExistingContact) => out.set(r.id, { ...r, hidden: !rowInAccess(access, 'contact', { ...r }) })
  for (let i = 0; i < phones.length; i += 125) {
    const { data, error } = await db.from('contacts').select(sel).eq('user_id', userId).in('phone', phones.slice(i, i + 125).flatMap(storedForms))
    if (error) throw error
    for (const r of data || []) add(r as ExistingContact)
  }
  for (let i = 0; i < emails.length; i += 150) {
    let q = db.from('contacts').select(sel).eq('user_id', userId).in('email', emails.slice(i, i + 150))
    if (emailsBefore) q = q.lt('created_at', emailsBefore)
    const { data, error } = await q
    if (error) throw error
    for (const r of data || []) add(r as ExistingContact)
  }
  return Array.from(out.values())
}

/** A row that was not saved: its e-mail is another contact's, the customer is not open to the person, the plan is full, or saving failed. */
export interface LeftOut { row: number; reason: 'email_match' | 'hidden' | 'limited' | 'not_saved' }

export interface CommitResult { created: number; updated: number; skipped: number; invalid: number; limited: number; left_out: LeftOut[] }

export interface CommitOptions {
  /** What the person who imports may see: other customers stay as they are, new ones become theirs. */
  access: RecordAccess
  /** Count what would happen; write nothing. */
  dryRun?: boolean
  /** Where the rows come from (csv, xlsx, hubspot …), kept on the new contacts. */
  source?: string
  /** Record what this batch created / changed (contact_import_items) so it can be rolled back. */
  jobId?: string | null
  /** When the batch began: rows sent in an earlier part of the same file are not "another contact with this e-mail". */
  startedAt?: string
}

/** Sample of the field changes a dry run found for existing contacts. */
export interface DryRunChange { row: number; phone: string; name: string; fields: string[] }

/** Write the classified rows: inserts in batches (contact limit respected), patches per strategy. */
export async function commitImport(db: Db, userId: string, cands: Candidate[], strategy: Strategy, opts: CommitOptions): Promise<CommitResult & { room?: number | null; changes?: DryRunChange[]; contactIds?: Map<string, string> }> {
  const existing = await existingFor(db, userId, cands, opts.access, opts.startedAt)
  const list = classify(cands, existing)
  const byId = new Map(existing.map(e => [e.id, e]))
  const result: CommitResult & { room?: number | null; changes?: DryRunChange[]; contactIds?: Map<string, string> } = { created: 0, updated: 0, skipped: 0, invalid: 0, limited: 0, left_out: [] }
  const contactIds = new Map<string, string>() // phone → contact id (created or updated)
  type Item = { job_id: string; user_id: string; contact_id: string; action: 'created' | 'updated'; before?: unknown }
  // Right after each write, so that an import that stops half way can still be undone.
  const record = async (items: Item[]) => {
    if (!items.length) return
    const { error } = await db.from('contact_import_items').insert(items)
    if (error && !isMissingDbObject(error)) throw error
  }

  const fresh = list.filter(c => c.verdict === 'new')
  const limit = await checkPlanLimit(userId, 'contacts')
  const room = !limit.allowed ? 0 : limit.limit <= 0 ? null : Math.max(0, limit.limit - limit.current) // null = no limit
  const toInsert = room === null ? fresh : fresh.slice(0, room)
  result.limited = fresh.length - toInsert.length
  for (const c of fresh.slice(toInsert.length)) result.left_out.push({ row: c.row, reason: 'limited' })
  const source_detail = { ...(opts.source ? { from: opts.source } : {}), ...(opts.jobId ? { job_id: opts.jobId } : {}) }
  if (opts.dryRun) { result.created = toInsert.length; result.room = room }
  else for (let i = 0; i < toInsert.length; i += 500) {
    const chunk = toInsert.slice(i, i + 500).map(c => ({
      user_id: userId, phone: c.phone, name: c.name || null, email: c.email || null, tags: c.tags, variables: c.vars, ...newContactFields(opts.access), source: 'import', source_detail,
    }))
    const { data, error } = await db.from('contacts').upsert(chunk, { onConflict: 'user_id,phone', ignoreDuplicates: true }).select('id, phone')
    if (error) throw error
    result.created += (data || []).length
    result.skipped += chunk.length - (data || []).length
    for (const r of (data || []) as { id: string; phone: string }[]) contactIds.set(r.phone, r.id)
    const added = chunk.filter(c => contactIds.has(c.phone)).map(c => ({ ...c, id: contactIds.get(c.phone)! }))
    await newContacts(userId, added, 'import')
    if (opts.jobId) await record((data || []).map(r => ({ job_id: opts.jobId!, user_id: userId, contact_id: r.id, action: 'created' })))
  }

  const updates = list.filter(c => c.verdict === 'update')
  const changes: DryRunChange[] = []
  for (let i = 0; i < updates.length; i += 20) {
    const items: Item[] = []
    await Promise.all(updates.slice(i, i + 20).map(async c => {
      const e = byId.get(c.existingId!)
      if (e) contactIds.set(c.phone, e.id)
      const patch = e ? mergePatch(e, c, strategy) : null
      if (!patch) { result.skipped++; return }
      if (opts.dryRun) {
        result.updated++
        if (changes.length < 20) changes.push({ row: c.row, phone: c.phone, name: c.name || e!.name || '', fields: Object.keys(patch) })
        return
      }
      const { error } = await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', e!.id).eq('user_id', userId)
      if (error) { result.skipped++; result.left_out.push({ row: c.row, reason: 'not_saved' }) }
      else {
        result.updated++
        if (opts.jobId) items.push({ job_id: opts.jobId, user_id: userId, contact_id: e!.id, action: 'updated', before: { name: e!.name, email: e!.email, tags: e!.tags || [], variables: e!.variables || {}, set: patch } })
      }
    }))
    await record(items)
  }
  for (const c of list) if (c.verdict === 'email_match' || c.verdict === 'hidden') result.left_out.push({ row: c.row, reason: c.verdict })
  result.left_out.sort((a, b) => a.row - b.row)
  result.skipped += list.filter(c => ['email_match', 'duplicate_in_file', 'hidden'].includes(c.verdict)).length
  result.invalid = list.filter(c => c.verdict === 'invalid').length
  if (opts.dryRun) result.changes = changes
  result.contactIds = contactIds
  return result
}

/** Puts back the notes this chat import replaced, unless the import they came from was undone meanwhile. */
async function restoreNotes(db: Db, userId: string, items: RollbackItem[]) {
  const back = items.flatMap(i => (i.action === 'note' && i.note_id && i.contact_id ? ((i.before as NoteBefore | null)?.replaced || []).map(n => ({ ...n, contact_id: i.contact_id! })) : []))
  for (let i = 0; i < back.length; i += 100) {
    const part = back.slice(i, i + 100)
    const { data: old, error } = await db.from('contact_import_items').select('id, contact_import_jobs!inner(status)').eq('user_id', userId).in('id', part.map(n => n.item)).is('note_id', null)
    if (error) throw error
    const open = new Set((old || []).filter(o => (o.contact_import_jobs as unknown as { status: string }).status !== 'rolled_back').map(o => o.id as string))
    for (const n of part.filter(x => open.has(x.item))) {
      const { data, error: failed } = await db.from('crm_notes').insert({ user_id: userId, contact_id: n.contact_id, author_id: n.author_id, body: n.body, created_at: n.created_at }).select('id').single()
      if (failed) throw failed
      const { error: linkErr } = await db.from('contact_import_items').update({ note_id: data.id }).eq('id', n.item)
      if (linkErr) throw linkErr
    }
  }
}

/** Imports of the account; a limited person sees and undoes only their own. */
export function importJobs(db: Db, userId: string, access: RecordAccess) {
  const q = db.from('contact_import_jobs').select('*').eq('user_id', userId)
  return access.limited ? q.eq('created_by', access.memberId!) : q
}

export interface RollbackResult {
  deleted: number; restored: number; notes: number; kept: number
  /** false: a very large batch ran out of time; call again to go on (the counts then include this call's). */
  done: boolean
  /** Days the deleted contacts stay in the recycle bin; null when the plan has none. */
  bin_days: number | null
}

/**
 * Undo one import batch (see importers/rollback.ts). Contacts used since the
 * import (messages, notes, deals …) are kept. `preview` only counts.
 */
export async function rollbackImport(db: Db, userId: string, jobId: string, actorId: string | null, opts: { preview?: boolean; access: RecordAccess }): Promise<RollbackResult> {
  const deadline = Date.now() + 18_000
  const { data: job, error: jobErr } = await importJobs(db, userId, opts.access).eq('id', jobId).maybeSingle()
  if (jobErr) throw jobErr
  if (!job) throw Object.assign(new Error('Import not found'), { status: 404, code: 'not_found' })
  const ok = rollbackAllowed(job as never)
  if (!ok.ok) throw Object.assign(new Error('This import cannot be rolled back'), { status: 409, code: `rollback_${ok.reason}` })
  const items: Array<RollbackItem & { id: string }> = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('contact_import_items').select('id, contact_id, note_id, action, before').eq('job_id', jobId).eq('user_id', userId).order('id').range(from, from + 999)
    if (error) throw error
    items.push(...((data || []) as Array<RollbackItem & { id: string }>))
    if (!data || data.length < 1000) break
  }
  // Contacts of a part that was cut off after saving them and before noting it down.
  const listed = new Set(items.map(i => i.contact_id))
  const { data: made, error: madeErr } = await db.from('contacts').select('id').eq('user_id', userId).eq('source', 'import').eq('source_detail->>job_id', jobId)
    .gte('created_at', String((job as { created_at: string }).created_at)).order('created_at', { ascending: false }).limit(1000)
  if (madeErr) throw madeErr
  const unlisted = (made || []).filter(c => !listed.has(c.id)).map(c => ({ job_id: jobId, user_id: userId, contact_id: c.id as string, action: 'created' as const }))
  if (unlisted.length && !opts.preview) {
    const { error } = await db.from('contact_import_items').insert(unlisted)
    if (error) throw error
  }
  items.push(...unlisted.map(i => ({ ...i, id: '', note_id: null, before: null })))
  const ids = Array.from(new Set(items.map(i => i.contact_id).filter(Boolean) as string[]))
  const contacts: ContactState[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('contacts').select('id, updated_at, name, email, tags, variables').eq('user_id', userId).in('id', ids.slice(i, i + 200))
    if (error) throw error
    contacts.push(...((data || []) as ContactState[]))
  }
  const plan = planRollback(items, contacts, batchEnd(job as never)!)
  const binDays = (await govPlanOf(userId)).allow_backups ? (await govSettings(userId)).recycle_bin_days || 30 : null
  const result: RollbackResult = { deleted: 0, restored: 0, notes: 0, kept: plan.kept, done: true, bin_days: binDays }

  if (opts.preview) {
    for (let i = 0; i < plan.deleteContacts.length; i += 1000) {
      const part = plan.deleteContacts.slice(i, i + 1000)
      const { data, error } = await db.rpc('crm_contacts_in_use', { p_owner: userId, p_ids: part, p_job: jobId })
      if (error) throw error
      result.kept += (data || []).length
      result.deleted += part.length - (data || []).length
    }
    return { ...result, restored: plan.restore.length, notes: plan.deleteNotes.length }
  }

  // Counts of an earlier call that ran out of time.
  const earlier = (job as { rollback_result?: Partial<RollbackResult> | null }).rollback_result
  for (const k of ['deleted', 'restored', 'notes'] as const) result[k] = earlier?.[k] || 0
  const save = (patch: Record<string, unknown>) => db.from('contact_import_jobs').update({
    rollback_result: { deleted: result.deleted, restored: result.restored, notes: result.notes, kept: result.kept }, ...patch,
  }).eq('id', jobId).eq('user_id', userId)
  const pause = async (): Promise<RollbackResult> => { await save({}); return { ...result, done: false } }

  for (let i = 0; i < plan.deleteContacts.length; i += 300) {
    if (Date.now() > deadline) return pause()
    const part = plan.deleteContacts.slice(i, i + 300)
    const { data, error } = await db.rpc('contact_import_delete', { p_owner: userId, p_job: jobId, p_ids: part, p_by: actorId, p_bin_days: binDays })
    if (error) throw error
    result.deleted += Number(data) || 0
    result.kept += part.length - (Number(data) || 0)
  }
  const itemOf = new Map(items.filter(i => i.action === 'updated').map(i => [i.contact_id, i.id]))
  for (let i = 0; i < plan.restore.length; i += 20) {
    if (Date.now() > deadline) return pause()
    const part = plan.restore.slice(i, i + 20)
    await Promise.all(part.map(async r => {
      const { error } = await db.from('contacts').update({ ...r.patch, updated_at: new Date().toISOString() }).eq('id', r.id).eq('user_id', userId)
      if (error) throw error
    }))
    // Done with these: a second call must not look at them again.
    const { error } = await db.from('contact_import_items').delete().eq('job_id', jobId).in('id', part.map(r => itemOf.get(r.id)))
    if (error) throw error
    result.restored += part.length
  }
  // Notes that a newer copy of the same chat replaced come back first.
  await restoreNotes(db, userId, items)
  for (let i = 0; i < plan.deleteNotes.length; i += 200) {
    const { error } = await db.from('crm_notes').delete().eq('user_id', userId).in('id', plan.deleteNotes.slice(i, i + 200))
    if (error) throw error
  }
  result.notes += plan.deleteNotes.length
  await save({ status: 'rolled_back', rolled_back_at: new Date().toISOString(), rolled_back_by: actorId })
  return result
}
