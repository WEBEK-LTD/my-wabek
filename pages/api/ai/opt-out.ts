import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()

  const { contact_id, opted_out } = req.body
  if (!contact_id) return res.status(400).json({ error: 'contact_id required' })
  if (await outOfScope(user, 'contact', contact_id)) return res.status(404).json({ error: 'Contact not found' })

  await db.from('contacts')
    .update({ ai_opted_out: opted_out !== false })
    .eq('id', contact_id)
    .eq('user_id', user.userId)

  return res.status(200).json({ success: true })
}
