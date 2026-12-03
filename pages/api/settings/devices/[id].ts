import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAuth(req, res)
  if (!user) return
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const id = req.query.id
  if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })
  const db = supabaseAdmin()
  const { data, error } = await db.from('trusted_devices').delete()
    .eq('id', id).eq('user_id', user.actualUserId || user.userId)
    .select('id')
  if (error) {
    console.error('[settings/devices] delete failed:', error.message)
    return res.status(500).json({ error: 'Could not remove the device', code: 'server_error' })
  }
  if (!data?.length) return res.status(404).json({ error: 'Device not found', code: 'not_found' })
  return res.status(200).json({ success: true })
}
