import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { PACK_LIST, packLang, packSummary } from '@/lib/onboarding/packs'
import { v1TemplatesAuth } from '@/lib/onboarding/api-v1'

// GET /api/v1/templates?lang=en|ar|fr|tr → industry template packs + whether each is installed
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await v1TemplatesAuth(req, res)
  if (!ctx) return
  const lang = packLang(req.query.lang)
  const { data, error } = await supabaseAdmin().from('template_pack_installs').select('pack_id, status, language, installed_at, uninstalled_at').eq('user_id', ctx.userId)
  if (error) return res.status(503).json({ error: 'Templates are not available yet', code: 'not_migrated' })
  const byId = new Map((data || []).map(r => [r.pack_id as string, r]))
  return res.status(200).json({ templates: PACK_LIST.map(p => ({ ...packSummary(p, lang), install: byId.get(p.id) || null })) })
}
