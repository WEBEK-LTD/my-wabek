import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { sanitizeLifecycleLabels as sanitizeLabels } from '@/lib/onboarding/lifecycle'

// GET /api/crm/lifecycle-labels → { labels: { lead?: "Inquiry", … } } (the account's own words for the fixed stages)
// PUT /api/crm/lifecycle-labels { labels } → replaces them ('' / missing = default wording). Industry template packs fill them too.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'crm')
  if (!user) return
  const db = supabaseAdmin()
  if (req.method === 'PUT') {
    const labels = sanitizeLabels(req.body?.labels)
    const r = await db.from('crm_settings').upsert({ user_id: user.userId, lifecycle_labels: labels, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (r.error) {
      if (isMissingDbObject(r.error)) return res.status(503).json({ error: 'Not set up yet', code: 'not_migrated' })
      console.error('[crm/lifecycle-labels] save:', r.error.message)
      return res.status(500).json({ error: 'Could not save the labels' })
    }
    return res.status(200).json({ labels })
  }
  const r = await db.from('crm_settings').select('lifecycle_labels').eq('user_id', user.userId).maybeSingle()
  if (r.error) {
    if (isMissingDbObject(r.error)) return res.status(200).json({ labels: {} })
    console.error('[crm/lifecycle-labels] load:', r.error.message)
    return res.status(500).json({ error: 'Could not load the labels' })
  }
  res.setHeader('Cache-Control', 'private, max-age=30')
  return res.status(200).json({ labels: sanitizeLabels((r.data as { lifecycle_labels?: unknown } | null)?.lifecycle_labels) })
}
