import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Hooks } from '@/lib/automation-hooks/v1'
import { ACTIONS, TRIGGERS } from '@/lib/automation-hooks/catalog'

// GET /api/v1/hooks/catalog   (hooks) → { triggers, actions }
// Triggers: subscribe with POST /api/v1/hooks. Actions are the existing public
// endpoints (method, path, API key scope and fields).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Hooks(req, res, { permission: 'hooks', methods: ['GET'] })
  if (!g) return
  return res.status(200).json({
    triggers: TRIGGERS.map(t => ({ key: t.key, requires: t.requires, fields: t.fields })),
    actions: ACTIONS,
  })
}
