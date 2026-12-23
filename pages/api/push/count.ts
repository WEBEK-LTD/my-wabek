import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { pushSetup } from '@/lib/web-push-keys'

/** GET → { count: subscribed browsers, ready: usable keys are saved, enabled: the switch is on } (admin). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  try {
    const [setup, subs] = await Promise.all([
      pushSetup(),
      supabaseAdmin().from('push_subscriptions').select('id', { count: 'exact', head: true }),
    ])
    if (subs.error) throw new Error(subs.error.message)
    return res.status(200).json({ count: subs.count || 0, ready: !!setup.keys, enabled: setup.enabled })
  } catch (e) {
    console.error('[push] count failed:', (e as Error).message)
    return res.status(500).json({ error: 'Could not read the subscribers', code: 'load_failed' })
  }
}
