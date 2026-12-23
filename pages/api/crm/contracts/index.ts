// Contracts — list (filters: status, q, contact_id) / create (+ optional send).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm } from '@/lib/crm-support/server'
import { CONTRACT_STATUSES } from '@/lib/crm-support/contracts-core'
import { contractSummary, createContract, requestMeta, sendContractLink, type ContractRow } from '@/lib/crm-support/contracts'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'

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
    if (status === 'awaiting') q = q.in('status', ['sent', 'viewed']).gt('expires_at', nowIso)
    else if (status === 'expired') q = q.or(`status.eq.expired,and(status.in.(sent,viewed),expires_at.lte.${nowIso})`)
    else if ((CONTRACT_STATUSES as readonly string[]).includes(status)) q = q.eq('status', status)
    if (isUuid(req.query.contact_id)) q = q.eq('contact_id', req.query.contact_id)
    const search = String(req.query.q || '').trim().replace(/[%,()*]/g, ' ').slice(0, 80)
    if (search) q = q.or(`title.ilike.%${search}%,signer_name.ilike.%${search}%,signer_phone.ilike.%${search.replace(/\D/g, '') || search}%`)
    const { data: rows, error, count } = await q.order('created_at', { ascending: false }).range((page - 1) * limit, page * limit - 1)
    if (error) return dbFail(res, 'contracts', error)

    // Counters for the filter chips
    const { data } = await applyAccess(db.from('contracts').select(branchContact('status, expires_at', access)).eq('user_id', caller.ownerId), access, 'contract').limit(5000)
    const all = data as unknown as { status: string; expires_at: string | null }[] | null
    const counts: Record<string, number> = { all: all?.length || 0, awaiting: 0, signed: 0, draft: 0, declined: 0, expired: 0, void: 0 }
    for (const c of all || []) {
      const open = (c.status === 'sent' || c.status === 'viewed')
      const expired = c.status === 'expired' || (open && c.expires_at && c.expires_at <= nowIso)
      if (expired) counts.expired++
      else if (open) counts.awaiting++
      else if (counts[c.status] !== undefined) counts[c.status]++
    }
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
