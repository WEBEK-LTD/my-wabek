// One contract — detail with audit trail / actions (send, resend, void) / delete a draft.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm } from '@/lib/crm-support/server'
import { effectiveStatus } from '@/lib/crm-support/contracts-core'
import { contractSummary, logContractEvent, requestMeta, sendContractLink, type ContractRow } from '@/lib/crm-support/contracts'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_esign')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('contracts').select('*').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'contract', error)
  if (!row || await outOfScope(caller.user, 'contract', id)) return res.status(404).json({ error: 'Not found' })
  const c = row as ContractRow

  if (req.method === 'GET') {
    const [{ data: events }, { data: contact }] = await Promise.all([
      db.from('contract_events').select('id, type, ip, user_agent, data, created_at').eq('contract_id', c.id).order('created_at'),
      c.contact_id ? db.from('contacts').select('id, name, phone').eq('id', c.contact_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    return res.status(200).json({ contract: { ...contractSummary(c), body: c.body, variables: c.variables }, events: events || [], contact })
  }

  if (req.method === 'PATCH') {
    const action = String(req.body?.action || '')
    const status = effectiveStatus(c)
    if (action === 'send' || action === 'resend') {
      if (!['draft', 'sent', 'viewed', 'expired'].includes(status)) return res.status(409).json({ error: 'This contract can no longer be sent', code: 'not_sendable' })
      if (c.status === 'expired') await db.from('contracts').update({ status: 'sent' }).eq('id', c.id)
      try {
        const days = parseInt(String(req.body?.expires_days || ''), 10)
        const s = await sendContractLink({ ...c, status: c.status === 'expired' ? 'sent' : c.status }, {
          actorId: caller.actorId, days: Number.isFinite(days) ? days : undefined,
          message: typeof req.body?.message === 'string' ? req.body.message.slice(0, 1500) : null, meta: requestMeta(req),
        })
        return res.status(200).json({ contract: contractSummary(s.contract), link: s.link, delivered: s.delivered, delivery_error: s.error })
      } catch (e) {
        return dbFail(res, 'contract-send', e as { message?: string })
      }
    }
    if (action === 'void') {
      if (status === 'signed' || status === 'void') return res.status(409).json({ error: 'This contract cannot be voided', code: 'not_voidable' })
      const { data, error: e2 } = await db.from('contracts').update({ status: 'void', token_hash: null, otp_hash: null, updated_at: new Date().toISOString() }).eq('id', c.id).select('*').single()
      if (e2) return dbFail(res, 'contract-void', e2)
      await logContractEvent(c, 'voided', requestMeta(req), { by: caller.actorId })
      return res.status(200).json({ contract: contractSummary(data as ContractRow) })
    }
    return res.status(400).json({ error: 'Unknown action' })
  }

  if (req.method === 'DELETE') {
    if (c.status !== 'draft') return res.status(409).json({ error: 'Only drafts can be deleted. Void a sent contract instead.', code: 'not_draft' })
    const { error: e3 } = await db.from('contracts').delete().eq('id', c.id).eq('user_id', caller.ownerId)
    if (e3) return dbFail(res, 'contract-delete', e3)
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
