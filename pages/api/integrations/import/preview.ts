import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { sendError, str } from '@/lib/integrations/api'
import { existingFor, importAuth } from '@/lib/integrations/import-server'
import { recordAccess } from '@/lib/governance/scope'
import { MAX_IMPORT_ROWS, classify, summarize, toCandidates, type ImportTarget } from '@/lib/integrations/import'

export const config = { api: { bodyParser: { sizeLimit: '8mb' } }, maxDuration: 26 }

// POST /api/integrations/import/preview { rows, mapping, default_cc? } → counts per verdict + samples.
// Nothing is written.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, false)
  if (!user) return
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, MAX_IMPORT_ROWS) : []
    const mapping = (req.body?.mapping || {}) as Record<string, ImportTarget>
    if (!Object.values(mapping).includes('phone')) return res.status(400).json({ error: 'Map a phone column', code: 'missing_phone_column' })
    const cands = toCandidates(rows, mapping, { defaultCc: str(req.body?.default_cc, 4).replace(/\D/g, '') || undefined })
    const list = classify(cands, await existingFor(db, user.userId, cands, await recordAccess(user)))
    const pick = (v: string) => list.filter(c => c.verdict === v).slice(0, 8).map(c => ({
      row: c.row, phone: c.phone, name: c.name, email: c.email, tags: c.tags, error: c.error, existing_name: c.existingName || null,
    }))
    return res.status(200).json({
      total: list.length, counts: summarize(list),
      samples: { new: pick('new'), update: pick('update'), email_match: pick('email_match'), duplicate_in_file: pick('duplicate_in_file'), invalid: pick('invalid'), hidden: pick('hidden') },
    })
  } catch (e) {
    return sendError(res, e, 'import.preview')
  }
}
