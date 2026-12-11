import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Hooks } from '@/lib/automation-hooks/v1'
import { supabaseAdmin } from '@/lib/supabase'

// GET /api/v1/hooks/me   (hooks) → { id, name, key_name }
// Connection test for Zapier / Make: the key is valid, may manage hooks and the plan includes Zapier & Make.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Hooks(req, res, { permission: 'hooks', methods: ['GET'] })
  if (!g) return
  const db = supabaseAdmin()
  const [{ data: user }, keyRow] = await Promise.all([
    db.from('users').select('id, name').eq('id', g.auth.userId).maybeSingle(),
    g.auth.keyId ? db.from('api_keys').select('name').eq('id', g.auth.keyId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return res.status(200).json({ id: g.auth.userId, name: (user?.name as string) || null, key_name: (keyRow.data?.name as string) || null })
}
