// Contact import — server side: gate, existing-contact lookup, commit.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '../auth'
import { checkPlanLimit } from '../middleware'
import type { Db } from './server'
import { integrationGate, planError } from './server'
import { type Candidate, type ExistingContact, type Strategy, classify, mergePatch } from './import'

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

export async function existingFor(db: Db, userId: string, cands: Candidate[]): Promise<ExistingContact[]> {
  const phones = Array.from(new Set(cands.filter(c => !c.error).map(c => c.phone)))
  const emails = Array.from(new Set(cands.filter(c => !c.error && c.email).map(c => c.email)))
  const out = new Map<string, ExistingContact>()
  const sel = 'id, phone, name, email, tags, variables'
  for (let i = 0; i < phones.length; i += 300) {
    const { data, error } = await db.from('contacts').select(sel).eq('user_id', userId).in('phone', phones.slice(i, i + 300))
    if (error) throw error
    for (const r of data || []) out.set(r.id, r as ExistingContact)
  }
  for (let i = 0; i < emails.length; i += 300) {
    const { data, error } = await db.from('contacts').select(sel).eq('user_id', userId).in('email', emails.slice(i, i + 300))
    if (error) throw error
    for (const r of data || []) out.set(r.id, r as ExistingContact)
  }
  return Array.from(out.values())
}

export interface CommitResult { created: number; updated: number; skipped: number; invalid: number; limited: number }

/** Write the classified rows: inserts in batches (contact limit respected), patches per strategy. */
export async function commitImport(db: Db, userId: string, cands: Candidate[], strategy: Strategy): Promise<CommitResult> {
  const existing = await existingFor(db, userId, cands)
  const list = classify(cands, existing)
  const byId = new Map(existing.map(e => [e.id, e]))
  const result: CommitResult = { created: 0, updated: 0, skipped: 0, invalid: 0, limited: 0 }

  const fresh = list.filter(c => c.verdict === 'new')
  const limit = await checkPlanLimit(userId, 'contacts')
  let room = limit.limit < 0 ? fresh.length : limit.limit === 0 && limit.allowed ? fresh.length : Math.max(0, limit.limit - limit.current)
  if (!limit.allowed) room = 0
  const toInsert = fresh.slice(0, room)
  result.limited = fresh.length - toInsert.length
  for (let i = 0; i < toInsert.length; i += 500) {
    const chunk = toInsert.slice(i, i + 500).map(c => ({
      user_id: userId, phone: c.phone, name: c.name || null, email: c.email || null, tags: c.tags, variables: c.vars,
    }))
    const { data, error } = await db.from('contacts').upsert(chunk, { onConflict: 'user_id,phone', ignoreDuplicates: true }).select('id')
    if (error) throw error
    result.created += (data || []).length
    result.skipped += chunk.length - (data || []).length
  }

  const updates = list.filter(c => c.verdict === 'update')
  for (let i = 0; i < updates.length; i += 20) {
    await Promise.all(updates.slice(i, i + 20).map(async c => {
      const e = byId.get(c.existingId!)
      const patch = e ? mergePatch(e, c, strategy) : null
      if (!patch) { result.skipped++; return }
      const { error } = await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', e!.id).eq('user_id', userId)
      if (error) result.skipped++
      else result.updated++
    }))
  }
  result.skipped += list.filter(c => c.verdict === 'email_match' || c.verdict === 'duplicate_in_file').length
  result.invalid = list.filter(c => c.verdict === 'invalid').length
  return result
}
