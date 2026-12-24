// GET /api/crm/contact-search?area=support|lead_capture&q= → { contacts: [{ id, name, phone }] }
// Contact picker of sections whose people may lack the contacts and CRM sections:
// needs edit rights in the calling section, finds only customers the member may
// see, and returns nothing but what the picker shows.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission } from '@/lib/auth'
import { searchClause } from '@/lib/contacts-query'
import { dbFail } from '@/lib/crm-support/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'
import { toLatinDigits } from '@/lib/bot-text'
import { supabaseAdmin } from '@/lib/supabase'

const AREAS = ['support', 'lead_capture'] as const

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const area = AREAS.find(a => a === req.query.area)
  if (!area) return res.status(400).json({ error: 'Invalid area' })
  const user = await requireOwnerOrPermission(req, res, area, 'edit')
  if (!user) return
  let q = applyAccess(supabaseAdmin().from('contacts').select('id, name, phone').eq('user_id', user.userId), await recordAccess(user), 'contact')
  const clause = searchClause(toLatinDigits(String(req.query.q || '').slice(0, 100)))
  if (clause) q = q.or(clause)
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(10)
  if (error) return dbFail(res, 'contact-search', error)
  return res.status(200).json({ contacts: (data || []).map((c: { id: string; name: string | null; phone: string }) => ({ id: c.id, name: c.name, phone: c.phone })) })
}
