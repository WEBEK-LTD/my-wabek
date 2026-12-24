import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid, check, str } from '@/lib/journeys/server'
import { sanitizeAssertions, sanitizeRunSettings, sanitizeScript, sanitizeSimContact } from '@/lib/journeys/sandbox'
import { checkAssertions, loadTarget, runSimulation, targetNodes, type TargetType } from '@/lib/journeys/sandbox-server'

/**
 * PUT    /api/sandbox/tests/:id { name?, contact?, script?, assertions?, use_rules?, start_at? }
 * DELETE /api/sandbox/tests/:id
 * POST   /api/sandbox/tests/:id   run the test case now (stores the result)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireJourneys(req, res, 'sandbox', { write: req.method !== 'GET' })
  if (!ctx) return
  const { db, userId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Test not found', code: 'not_found' })
  try {
    const tc = check(await db.from('sandbox_test_cases').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as Record<string, unknown> | null
    if (!tc) return res.status(404).json({ error: 'Test not found', code: 'not_found' })
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if ('name' in b) { const n = str(b.name, 120); if (!n) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] }); patch.name = n }
      if ('contact' in b) patch.contact = sanitizeSimContact(b.contact)
      if ('script' in b) { const s = sanitizeScript(b.script); if (!s) return res.status(400).json({ error: 'The test script is not valid', code: 'invalid_fields', fields: ['script'] }); patch.script = s }
      if ('assertions' in b) { const a = sanitizeAssertions(b.assertions); if (!a) return res.status(400).json({ error: 'The checks are not valid', code: 'invalid_fields', fields: ['assertions'] }); patch.assertions = a }
      Object.assign(patch, sanitizeRunSettings(b))
      return res.status(200).json({ test: check(await db.from('sandbox_test_cases').update(patch).eq('id', id).eq('user_id', userId).select('*').single()) })
    }
    if (req.method === 'DELETE') {
      check(await db.from('sandbox_test_cases').delete().eq('id', id).eq('user_id', userId))
      return res.status(200).json({ ok: true })
    }
    if (req.method === 'POST') {
      // With the rules and at the time it was saved with; a test from before that runs without the rules, so the hour does not matter.
      const target = await loadTarget(db, userId, tc.target_type as TargetType, tc.target_id as string)
      const result = await runSimulation(db, userId, target, sanitizeSimContact(tc.contact), sanitizeScript(tc.script) || [], { useRules: tc.use_rules === true, startAt: tc.start_at ? Date.parse(String(tc.start_at)) : undefined })
      const checks = checkAssertions(result, sanitizeAssertions(tc.assertions) || [])
      const passed = checks.every(c => c.passed)
      await db.from('sandbox_test_cases').update({ last_run_at: new Date().toISOString(), last_passed: passed, last_result: { checks, status: result.status } }).eq('id', id).eq('user_id', userId)
      return res.status(200).json({ result, checks, passed, nodes: targetNodes(target) })
    }
    res.setHeader('Allow', 'PUT, DELETE, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
