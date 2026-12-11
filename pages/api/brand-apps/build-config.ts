import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { brandJson } from '@/lib/brand-apps/brand'
import { buildSecretOk, dbError } from '@/lib/brand-apps/server'
import { signedCrmUrl } from '@/lib/crm-support/crm-storage'

// GET /api/brand-apps/build-config?id=<request id>   (Authorization: Bearer $BRAND_BUILD_SECRET)
// Called by .github/workflows/mobile-brand-build.yml: the brand JSON + 10-minute
// download URLs of the icon and splash image. Never exposed to browsers.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!buildSecretOk(req)) return res.status(401).json({ error: 'Unauthorized' })
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'id required' })
  try {
    const { data: row, error } = await supabaseAdmin().from('brand_app_requests').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ error: 'Not found' })
    if (!['requested', 'building', 'in_review', 'live'].includes(row.status)) return res.status(409).json({ error: `Request is ${row.status}` })
    if (!row.icon_path || !row.splash_path) return res.status(409).json({ error: 'Icon or splash missing' })
    const [icon, splash] = await Promise.all([signedCrmUrl(row.icon_path, 600), signedCrmUrl(row.splash_path, 600)])
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ brand: brandJson(row), assets: { icon, splash } })
  } catch (e) {
    return dbError(res, e, 'build-config')
  }
}
