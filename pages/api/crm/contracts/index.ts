// Contracts — list (filters: status, q, contact_id) / create (+ optional send).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm } from '@/lib/crm-support/server'
import { CONTRACT_STATUSES } from '@/lib/crm-support/contracts-core'
import { contractSummary, createContract, requestMeta, sendContractLink, type ContractRow } from '@/lib/crm-support/contracts'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'

/** Rows of one filter chip: a sent contract past its date counts as expired. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withStatus<Q extends { in: any; eq: any; or: any }>(q: Q, status: string, nowIso: string): Q {
  if (status === 'awaiting') return q.in('status', ['sent', 'viewed']).or(`expires_at.is.null,expires_at.gt.${nowIso}`)
  if (status === 'expired') return q.or(`status.eq.expired,and(status.in.(sent,viewed),expires_at.lte.${nowIso})`)
  return (CONTRACT_STATUSES as readonly string[]).includes(status) ? q.eq('status', status) : q
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_esign')
  if (!caller) return
  const db = supabaseAdmin()
  const access = await recordAccess(caller.user)

  if (req.method === 'GET') {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 200)
    const page = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1)
    let q = applyAccess(db.from('contracts').select(branchContact('*', access), { count: 'exact' }).eq('user_id', caller.ownerId), access, 'contract')
    const status = String(req.query.status || '')
    const nowIso = new Date().toISOString()
    q = withStatus(q, status, nowIso)
    if (isUuid(req.query.contact_id)) q = q.eq('contact_id', req.query.contact_id)
    const search = String(req.query.q || '').trim().replace(/[%,()*]/g, ' ').slice(0, 80)
    if (search) q = q.or(`title.ilike.%${search}%,signer_name.ilike.%${search}%,signer_phone.ilike.%${search.replace(/\D/g, '') || search}%`)
    const { data: rows, error, count } = await q.order('created_at', { ascending: false }).order('id').range((page - 1) * limit, page * limit - 1)
    if (error) return dbFail(res, 'contracts', error)

    // Counters for the filter chips
    if (page > 1 || req.query.contact_id) return res.status(200).json({ contracts: (rows || []).map(c => contractSummary(c as unknown as ContractRow)), total: count || 0 })
    const counted = await Promise.all(['all', 'awaiting', 'signed', 'draft', 'declined', 'expired', 'void'].map(async s => {
      const r = await withStatus(applyAccess(db.from('contracts').select(branchContact('id', access), { count: 'exact', head: true }).eq('user_id', caller.ownerId), access, 'contract'), s, nowIso)
      return [s, r.count || 0] as const
    }))
    const counts = Object.fromEntries(counted)
    return res.status(200).json({ contracts: (rows || []).map(c => contractSummary(c as unknown as ContractRow)), total: count || 0, counts })
  }

  if (req.method === 'POST') {
    try {
      const r = await createContract(caller.ownerId, caller.actorId, req.body || {}, { access })
      if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code, missing: r.missing })
      if (req.body?.send === true) {
        const days = parseInt(String(req.body?.expires_days || ''), 10)
        const s = await sendContractLink(r.contract, { actorId: caller.actorId, days: Number.isFinite(days) ? days : undefined, message: typeof req.body?.message === 'string' ? req.body.message.slice(0, 1500) : null, meta: requestMeta(req) })
        return res.status(201).json({ contract: contractSummary(s.contract), link: s.link, delivered: s.delivered, delivery_error: s.error })
      }
      return res.status(201).json({ contract: contractSummary(r.contract) })
    } catch (e) {
      return dbFail(res, 'contracts', e as { message?: string })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
