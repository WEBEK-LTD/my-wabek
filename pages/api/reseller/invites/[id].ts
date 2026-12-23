import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const { id } = req.query
  if (typeof id !== 'string') return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })

  if (req.method === 'PUT') {
    const { is_active, label } = req.body || {}
    const updates: Record<string, unknown> = {}
    if (typeof is_active === 'boolean') updates.is_active = is_active
    if (typeof label === 'string' && label.length <= 100) updates.label = label
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update', code: 'invalid_input' })
    const { data, error } = await db.from('reseller_invites').update(updates).eq('id', id).eq('reseller_id', user.userId).select().maybeSingle()
    if (error) {
      console.error('[reseller/invites] update failed:', error.message)
      return res.status(500).json({ error: 'Could not update the invite', code: 'server_error' })
    }
    if (!data) return res.status(404).json({ error: 'Invite not found', code: 'not_found' })
    return res.status(200).json({ invite: data })
  }

  if (req.method === 'DELETE') {
    // Customers who signed up before their discount was kept with them read it from
    // the link: write it down for them before the link goes.
    const { data: invite, error: readErr } = await db.from('reseller_invites').select('id, code, discount_pct').eq('id', id).eq('reseller_id', user.userId).maybeSingle()
    if (!readErr && !invite) return res.status(404).json({ error: 'Invite not found', code: 'not_found' })
    const keep = () => db.from('reseller_referrals').update({ discount_pct: Number(invite?.discount_pct || 0) }).eq('reseller_id', user.userId).is('discount_pct', null)
    const keepErr = readErr || (await keep().eq('invite_id', invite!.id)).error || (await keep().eq('invite_code', invite!.code)).error
    if (keepErr) {
      console.error('[reseller/invites] discounts could not be kept:', keepErr.message)
      return res.status(500).json({ error: 'Could not delete the invite', code: 'server_error' })
    }
    const { data, error } = await db.from('reseller_invites').delete().eq('id', id).eq('reseller_id', user.userId).select('id')
    if (error) {
      console.error('[reseller/invites] delete failed:', error.message)
      return res.status(500).json({ error: 'Could not delete the invite', code: 'server_error' })
    }
    if (!data?.length) return res.status(404).json({ error: 'Invite not found', code: 'not_found' })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
