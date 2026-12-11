import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Hooks } from '@/lib/automation-hooks/v1'
import { subscribeHook, listRestHooks } from '@/lib/automation-hooks/hooks'
import { hookSource, isTriggerKey, TRIGGER_KEYS } from '@/lib/automation-hooks/catalog'
import { supabaseAdmin } from '@/lib/supabase'

// POST /api/v1/hooks   (hooks) { event, target_url, source?: 'zapier'|'make'|'rest_hook', label? }
//   → 201 { id, event, target_url, source, created_at, secret }   REST-hook subscribe (Zapier / Make)
// GET  /api/v1/hooks   (hooks) → { hooks }   this account's REST-hook subscriptions
// Deliveries: POST target_url { event, created_at, data } signed with X-WABEK-Signature
// (HMAC-SHA256 of `${timestamp}.${body}` with `secret`), retried with backoff.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Hooks(req, res, { permission: 'hooks', methods: ['GET', 'POST'] })
  if (!g) return
  try {
    if (req.method === 'GET') {
      const hooks = await listRestHooks(supabaseAdmin(), g.auth.userId)
      return res.status(200).json({ hooks: hooks.map(({ target_url, ...h }) => ({ ...h, target_url })) })
    }
    const event = g.body.event
    if (!isTriggerKey(event)) return res.status(400).json({ error: `Unknown event. Supported: ${TRIGGER_KEYS.join(', ')}`, code: 'invalid_event' })
    const r = await subscribeHook(g.auth.userId, {
      event, target_url: g.body.target_url ?? g.body.targetUrl ?? g.body.url, source: hookSource(g.body.source),
      label: g.body.label, apiKeyId: g.auth.keyId || null,
    })
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code })
    return res.status(201).json({ ...r.hook, secret: r.secret })
  } catch (e) {
    console.error('[v1/hooks] failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not save the subscription' })
  }
}
