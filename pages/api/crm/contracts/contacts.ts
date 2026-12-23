// Contact picker for the contract composer (support members may lack the
// contacts section, so this is scoped to what a contract needs).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, requireCrm } from '@/lib/crm-support/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_esign')
  if (!caller) return
  const term = String(req.query.q || '').trim().replace(/[%,()*]/g, ' ').slice(0, 60)
  let q = applyAccess(supabaseAdmin().from('contacts').select('id, name, phone, email').eq('user_id', caller.ownerId), await recordAccess(caller.user), 'contact')
  if (term) {
    const digits = term.replace(/\D/g, '')
    q = q.or([`name.ilike.%${term}%`, `email.ilike.%${term}%`, digits ? `phone.ilike.%${digits}%` : null].filter(Boolean).join(','))
  }
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(10)
  if (error) return dbFail(res, 'contract-contacts', error)
  return res.status(200).json({ contacts: data || [] })
}
