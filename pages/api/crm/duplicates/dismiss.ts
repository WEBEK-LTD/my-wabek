import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuidLike } from '@/lib/crm/core'
import { chunks } from '@/lib/contacts-query'
import { crmDbError, requireCrm } from '@/lib/crm/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/** POST /api/crm/duplicates/dismiss (Pro) { ids: uuid[] (2–200) } — "not duplicates": every pair is remembered. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, { write: true, feature: 'allow_crm_dedupe' })
  if (!ctx) return
  const raw = (req.body || {}).ids
  const ids = Array.isArray(raw) ? Array.from(new Set(raw.filter(isUuidLike))) : []
  if (ids.length < 2 || ids.length > 200) return res.status(400).json({ error: 'ids (2–200) required' })
  const { data: own, error } = await applyAccess(ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).in('id', ids), await recordAccess(ctx.user), 'contact')
  if (error) return crmDbError(res, error, 'dismiss check')
  const valid = (own || []).map(r => r.id as string).sort()
  const pairs: Array<{ user_id: string; contact_a: string; contact_b: string }> = []
  for (let i = 0; i < valid.length; i++) for (let j = i + 1; j < valid.length; j++) pairs.push({ user_id: ctx.ownerId, contact_a: valid[i], contact_b: valid[j] })
  if (!pairs.length) return res.status(404).json({ error: 'Contact not found' })
  for (const part of chunks(pairs, 2000)) {
    const { error: iErr } = await ctx.db.from('crm_duplicate_dismissals').upsert(part, { onConflict: 'user_id,contact_a,contact_b', ignoreDuplicates: true })
    if (iErr) return crmDbError(res, iErr, 'dismiss')
  }
  return res.status(200).json({ success: true, pairs: pairs.length })
}
