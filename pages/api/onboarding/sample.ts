import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { packLang } from '@/lib/onboarding/packs'
import { createSampleData, removeSampleData } from '@/lib/onboarding/sample'
import { CrmError } from '@/lib/crm/deals'

// POST   /api/onboarding/sample { lang? } → create the labelled sample contacts + deals (once)
// DELETE /api/onboarding/sample            → remove every sample row
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'onboarding')
  if (!user) return
  try {
    if (req.method === 'DELETE') {
      const removed = await removeSampleData(user.userId)
      return res.status(200).json({ ok: true, removed })
    }
    let lang = packLang(req.body?.lang, 'en')
    if (!req.body?.lang) {
      const { data } = await supabaseAdmin().from('users').select('language').eq('id', user.userId).maybeSingle()
      lang = packLang((data as { language?: string } | null)?.language, 'en')
    }
    const sample = await createSampleData(user.userId, lang)
    return res.status(200).json({ ok: true, sample })
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'Sample data is not set up yet', code: 'not_migrated' })
    if (e instanceof CrmError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[onboarding/sample] error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not update the sample data' })
  }
}
