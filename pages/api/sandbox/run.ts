import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid } from '@/lib/journeys/server'
import { sanitizeAssertions, sanitizeScript, sanitizeSimContact } from '@/lib/journeys/sandbox'
import { checkAssertions, loadTarget, runSimulation, targetNodes, TARGET_TYPES, type TargetType } from '@/lib/journeys/sandbox-server'

/**
 * POST /api/sandbox/run
 *   { target_type: 'journey'|'automation'|'chatbot', target_id, version?, contact, script, assertions?, use_rules?, start_at?, trigger_vars? }
 * → the simulated run (transcript, step-by-step trace with variables) and assertion results.
 * Read-only: nothing is sent and nothing is written.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  // A POST only for its size: whoever may see journeys may try them.
  const ctx = await requireJourneys(req, res, ['sandbox', 'journeys'], { write: false })
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  const type = String(b.target_type) as TargetType
  if (!TARGET_TYPES.includes(type) || !isUuid(b.target_id)) return res.status(400).json({ error: 'Pick what to test', code: 'invalid_fields', fields: ['target_id'] })
  // The journey builder's own "Test" panel works on Business (journeys) without the sandbox page.
  if (!ctx.access.sandbox && type !== 'journey') return res.status(403).json({ error: 'Your plan does not include the test sandbox', code: 'plan_feature', feature: 'allow_flow_sandbox', upgrade_required: true })
  const script = sanitizeScript(b.script ?? [])
  if (!script) return res.status(400).json({ error: 'The test script is not valid', code: 'invalid_fields', fields: ['script'] })
  const assertions = b.assertions === undefined ? [] : sanitizeAssertions(b.assertions)
  if (!assertions) return res.status(400).json({ error: 'The checks are not valid', code: 'invalid_fields', fields: ['assertions'] })
  try {
    const target = await loadTarget(ctx.db, ctx.userId, type, b.target_id as string, Number(b.version) > 0 ? Number(b.version) : null)
    const tv = b.trigger_vars && typeof b.trigger_vars === 'object' ? Object.fromEntries(Object.entries(b.trigger_vars as Record<string, unknown>).slice(0, 20).map(([k, v]) => [k.slice(0, 40), String(v ?? '').slice(0, 200)])) : undefined
    const result = await runSimulation(ctx.db, ctx.userId, target, sanitizeSimContact(b.contact), script, { useRules: b.use_rules !== false, startAt: Number(b.start_at) || undefined, triggerVars: tv })
    const checks = checkAssertions(result, assertions)
    return res.status(200).json({ result, checks, passed: checks.every(c => c.passed), nodes: targetNodes(target), target: { type, id: target.id, name: target.name } })
  } catch (e) { return sendError(res, e) }
}
