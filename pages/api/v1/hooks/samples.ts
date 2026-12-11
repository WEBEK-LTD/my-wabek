import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Hooks } from '@/lib/automation-hooks/v1'
import { sampleItems } from '@/lib/automation-hooks/hooks'
import { isTriggerKey, TRIGGER_KEYS } from '@/lib/automation-hooks/catalog'
import { supabaseAdmin } from '@/lib/supabase'

// GET /api/v1/hooks/samples?event=<trigger>&limit=3 (≤ 50)   (hooks)
//   → [ {…}, … ]   the account's latest real records in the delivered (flattened) shape,
//   newest first — Zapier performList / Make sample, also usable for polling.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Hooks(req, res, { permission: 'hooks', methods: ['GET'] })
  if (!g) return
  const event = req.query.event
  if (!isTriggerKey(event)) return res.status(400).json({ error: `Unknown event. Supported: ${TRIGGER_KEYS.join(', ')}`, code: 'invalid_event' })
  try {
    return res.status(200).json(await sampleItems(supabaseAdmin(), g.auth.userId, event, req.query.limit))
  } catch (e) {
    console.error('[v1/hooks] samples failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load samples' })
  }
}
