import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid, check, str } from '@/lib/journeys/server'
import { sanitizeAssertions, sanitizeRunSettings, sanitizeScript, sanitizeSimContact } from '@/lib/journeys/sandbox'
import { TARGET_TYPES, type TargetType } from '@/lib/journeys/sandbox-server'

/**
 * GET  /api/sandbox/tests?target_type=&target_id=   saved test cases (all, or of one target)
 * POST /api/sandbox/tests { target_type, target_id, name, contact, script, assertions, use_rules?, start_at? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method === 'POST'
  const ctx = await requireJourneys(req, res, 'sandbox', { write })
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') {
      let q = db.from('sandbox_test_cases').select('*').eq('user_id', userId).order('updated_at', { ascending: false }).limit(200)
      if (TARGET_TYPES.includes(String(req.query.target_type) as TargetType)) q = q.eq('target_type', String(req.query.target_type))
      if (isUuid(req.query.target_id)) q = q.eq('target_id', String(req.query.target_id))
      return res.status(200).json({ tests: check(await q) })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const type = String(b.target_type) as TargetType
      const name = str(b.name, 120)
      const script = sanitizeScript(b.script ?? [])
      const assertions = sanitizeAssertions(b.assertions ?? [])
      const errors = [!TARGET_TYPES.includes(type) || !isUuid(b.target_id) ? 'target_id' : null, !name ? 'name' : null, !script ? 'script' : null, !assertions ? 'assertions' : null].filter(Boolean)
      if (errors.length) return res.status(400).json({ error: 'Some fields are not valid', code: 'invalid_fields', fields: errors })
      const row = check(await db.from('sandbox_test_cases').insert({
        user_id: userId, target_type: type, target_id: b.target_id, name, contact: sanitizeSimContact(b.contact), script, assertions, ...sanitizeRunSettings(b), created_by: ctx.actorId,
      }).select('*').single())
      return res.status(201).json({ test: row })
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
