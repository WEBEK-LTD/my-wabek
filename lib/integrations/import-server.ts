// Contact import — server side: gate, existing-contact lookup, commit.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '../auth'
import { checkPlanLimit } from '../middleware'
import type { Db } from './server'
import { integrationGate, planError } from './server'
import { type Candidate, type ExistingContact, type Strategy, classify, mergePatch } from './import'
import { isMissingDbObject } from '../db-compat'
import { type ContactState, type RollbackItem, planRollback, rollbackAllowed } from './importers/rollback'
import { newContactFields, rowInAccess, type RecordAccess } from '../governance/scope'
import { governDeleteContacts } from '../governance/audit'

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

export async function existingFor(db: Db, userId: string, cands: Candidate[], access: RecordAccess): Promise<ExistingContact[]> {
  const phones = Array.from(new Set(cands.filter(c => !c.error).map(c => c.phone)))
  const emails = Array.from(new Set(cands.filter(c => !c.error && c.email).map(c => c.email)))
  const out = new Map<string, ExistingContact>()
  const sel = 'id, phone, name, email, tags, variables, owner_id, branch_id'
  const add = (r: ExistingContact) => out.set(r.id, { ...r, hidden: !rowInAccess(access, 'contact', { ...r }) })
  for (let i = 0; i < phones.length; i += 300) {
    const { data, error } = await db.from('contacts').select(sel).eq('user_id', userId).in('phone', phones.slice(i, i + 300))
    if (error) throw error
    for (const r of data || []) add(r as ExistingContact)
  }
  for (let i = 0; i < emails.length; i += 300) {
    const { data, error } = await db.from('contacts').select(sel).eq('user_id', userId).in('email', emails.slice(i, i + 300))
    if (error) throw error
    for (const r of data || []) add(r as ExistingContact)
  }
  return Array.from(out.values())
}

export interface CommitResult { created: number; updated: number; skipped: number; invalid: number; limited: number }

export interface CommitOptions {
  /** What the person who imports may see: other customers stay as they are, new ones become theirs. */
  access: RecordAccess
  /** Count what would happen; write nothing. */
  dryRun?: boolean
  /** Record what this batch created / changed (contact_import_items) so it can be rolled back. */
  jobId?: string | null
}

/** Sample of the field changes a dry run found for existing contacts. */
export interface DryRunChange { row: number; phone: string; name: string; fields: string[] }

/** Write the classified rows: inserts in batches (contact limit respected), patches per strategy. */
export async function commitImport(db: Db, userId: string, cands: Candidate[], strategy: Strategy, opts: CommitOptions): Promise<CommitResult & { changes?: DryRunChange[]; contactIds?: Map<string, string> }> {
  const existing = await existingFor(db, userId, cands, opts.access)
  const list = classify(cands, existing)
  const byId = new Map(existing.map(e => [e.id, e]))
  const result: CommitResult & { changes?: DryRunChange[]; contactIds?: Map<string, string> } = { created: 0, updated: 0, skipped: 0, invalid: 0, limited: 0 }
  const contactIds = new Map<string, string>() // phone → contact id (created or updated)
  const items: Array<{ job_id: string; user_id: string; contact_id: string; action: 'created' | 'updated'; before?: unknown }> = []

  const fresh = list.filter(c => c.verdict === 'new')
  const limit = await checkPlanLimit(userId, 'contacts')
  let room = limit.limit < 0 ? fresh.length : limit.limit === 0 && limit.allowed ? fresh.length : Math.max(0, limit.limit - limit.current)
  if (!limit.allowed) room = 0
  const toInsert = fresh.slice(0, room)
  result.limited = fresh.length - toInsert.length
  if (opts.dryRun) result.created = toInsert.length
  else for (let i = 0; i < toInsert.length; i += 500) {
    const chunk = toInsert.slice(i, i + 500).map(c => ({
      user_id: userId, phone: c.phone, name: c.name || null, email: c.email || null, tags: c.tags, variables: c.vars, ...newContactFields(opts.access),
    }))
    const { data, error } = await db.from('contacts').upsert(chunk, { onConflict: 'user_id,phone', ignoreDuplicates: true }).select('id, phone')
    if (error) throw error
    result.created += (data || []).length
    result.skipped += chunk.length - (data || []).length
    for (const r of (data || []) as { id: string; phone: string }[]) {
      contactIds.set(r.phone, r.id)
      if (opts.jobId) items.push({ job_id: opts.jobId, user_id: userId, contact_id: r.id, action: 'created' })
    }
  }

  const updates = list.filter(c => c.verdict === 'update')
  const changes: DryRunChange[] = []
  for (let i = 0; i < updates.length; i += 20) {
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
      if (error) result.skipped++
      else {
        result.updated++
        if (opts.jobId) items.push({ job_id: opts.jobId, user_id: userId, contact_id: e!.id, action: 'updated', before: { name: e!.name, email: e!.email, tags: e!.tags || [], variables: e!.variables || {} } })
      }
    }))
  }
  result.skipped += list.filter(c => ['email_match', 'duplicate_in_file', 'hidden'].includes(c.verdict)).length
  result.invalid = list.filter(c => c.verdict === 'invalid').length
  if (opts.dryRun) result.changes = changes
  result.contactIds = contactIds
  for (let i = 0; i < items.length; i += 500) {
    const { error } = await db.from('contact_import_items').insert(items.slice(i, i + 500))
    if (error && !isMissingDbObject(error)) throw error
  }
  return result
}

/** Imports of the account; a limited person sees and undoes only their own. */
export function importJobs(db: Db, userId: string, access: RecordAccess) {
  const q = db.from('contact_import_jobs').select('*').eq('user_id', userId)
  return access.limited ? q.eq('created_by', access.memberId!) : q
}

/** Undo one import batch (see importers/rollback.ts). Returns the counts. */
export async function rollbackImport(db: Db, req: NextApiRequest, actor: Pick<JWTPayload, 'userId' | 'actualUserId' | 'email'>, jobId: string, access: RecordAccess): Promise<{ deleted: number; restored: number; notes: number; kept: number }> {
  const { userId } = actor
  const { data: job, error: jobErr } = await importJobs(db, userId, access).eq('id', jobId).maybeSingle()
  if (jobErr) throw jobErr
  if (!job) throw Object.assign(new Error('Import not found'), { status: 404, code: 'not_found' })
  const ok = rollbackAllowed(job as never)
  if (!ok.ok) throw Object.assign(new Error('This import cannot be rolled back'), { status: 409, code: `rollback_${ok.reason}` })
  const items: RollbackItem[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('contact_import_items').select('contact_id, note_id, action, before').eq('job_id', jobId).eq('user_id', userId).range(from, from + 999)
    if (error) throw error
    items.push(...((data || []) as RollbackItem[]))
    if (!data || data.length < 1000) break
  }
  const ids = Array.from(new Set(items.map(i => i.contact_id).filter(Boolean) as string[]))
  const contacts: ContactState[] = []
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db.from('contacts').select('id, updated_at').eq('user_id', userId).in('id', ids.slice(i, i + 300))
    if (error) throw error
    contacts.push(...((data || []) as ContactState[]))
  }
  const plan = planRollback(items, contacts, (job as { finished_at: string }).finished_at)
  for (let i = 0; i < plan.deleteNotes.length; i += 300) {
    const { error } = await db.from('crm_notes').delete().eq('user_id', userId).in('id', plan.deleteNotes.slice(i, i + 300))
    if (error) throw error
  }
  for (let i = 0; i < plan.restore.length; i += 20) {
    await Promise.all(plan.restore.slice(i, i + 20).map(async r => {
      const { error } = await db.from('contacts').update({ ...r.patch, updated_at: new Date().toISOString() }).eq('id', r.id).eq('user_id', userId)
      if (error) throw error
    }))
  }
  const deleted = await governDeleteContacts(req, actor, plan.deleteContacts)
  const result = { deleted, restored: plan.restore.length, notes: plan.deleteNotes.length, kept: plan.kept }
  await db.from('contact_import_jobs').update({ status: 'rolled_back', rolled_back_at: new Date().toISOString(), rolled_back_by: actor.actualUserId || userId, rollback_result: result }).eq('id', jobId).eq('user_id', userId)
  return result
}
