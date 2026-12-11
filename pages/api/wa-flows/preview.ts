import type { NextApiRequest, NextApiResponse } from 'next'
import { buildFlow, loadCustomDefs } from '@/lib/wa-flows/server'
import { validateFlowJson } from '@/lib/wa-flows/flow-json'
import { requireFlows, sendFlowError } from '@/lib/wa-flows/api'
import { isFlowKind, isFlowLang } from '@/lib/wa-flows/types'

// POST /api/wa-flows/preview — { kind, language, settings } → the Flow JSON the builder would publish.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFlows(req, res, { write: false })
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  if (!isFlowKind(b.kind)) return res.status(400).json({ error: 'Invalid kind', code: 'invalid_fields', fields: ['kind'] })
  try {
    const { json, built } = buildFlow(b.kind, isFlowLang(b.language) ? b.language : 'en', b.settings, await loadCustomDefs(ctx.db, ctx.ownerId))
    return res.status(200).json({ flow_json: json, fields: built.fields.map(f => ({ name: f.name, role: f.role, key: f.key ?? null })), errors: validateFlowJson(json) })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
