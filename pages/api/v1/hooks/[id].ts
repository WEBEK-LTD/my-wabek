import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Hooks } from '@/lib/automation-hooks/v1'
import { unsubscribeHook } from '@/lib/automation-hooks/hooks'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// DELETE /api/v1/hooks/{id}   (hooks) → { deleted: true }   REST-hook unsubscribe.
// Only subscriptions made through the API (Zapier / Make / REST hooks); webhooks
// created on the Integrations page are never removed here. Unknown id → 404.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Hooks(req, res, { permission: 'hooks', methods: ['DELETE'] })
  if (!g) return
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
  try {
    if (!(await unsubscribeHook(g.auth.userId, id))) return res.status(404).json({ error: 'Subscription not found' })
    return res.status(200).json({ deleted: true })
  } catch (e) {
    console.error('[v1/hooks] delete failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not remove the subscription' })
  }
}
