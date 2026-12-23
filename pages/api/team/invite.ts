import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { authRateLimitAsync } from '@/lib/middleware'
import { inviteExpired } from '@/lib/team-seats'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return
  const { token } = req.query
  if (typeof token !== 'string' || !/^[a-f0-9]{32,128}$/i.test(token)) {
    return res.status(400).json({ error: 'token required' })
  }

  const db = supabaseAdmin()
  const { data: invite, error } = await db.from('team_members')
    .select('*, owner:owner_id(name)')
    .eq('invite_token', token).eq('status', 'pending').maybeSingle()
  if (error) return res.status(500).json({ error: 'Could not load the invitation', code: 'server_error' })
  if (!invite || inviteExpired(invite)) return res.status(404).json({ error: 'Invalid or expired invitation' })

  return res.status(200).json({
    invite: {
      name: invite.name,
      email: invite.email,
      role: invite.role,
      owner_name: invite.owner?.name,
    }
  })
}
