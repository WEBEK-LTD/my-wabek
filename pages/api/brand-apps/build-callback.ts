import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { addBrandEvent, buildSecretOk, dbError } from '@/lib/brand-apps/server'

// POST /api/brand-apps/build-callback { id, result: 'started' | 'succeeded' | 'failed', run_url, platform }
// (Authorization: Bearer $BRAND_BUILD_SECRET) — the workflow reports its run.
// A started build moves a requested app to "building"; the team moves it on to
// "in review" after uploading to the stores.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!buildSecretOk(req)) return res.status(401).json({ error: 'Unauthorized' })
  const id = String(req.body?.id || '')
  const result = ['started', 'succeeded', 'failed'].includes(String(req.body?.result)) ? String(req.body.result) : null
  const runUrl = typeof req.body?.run_url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(req.body.run_url) ? req.body.run_url : null
  const platform = ['both', 'android', 'ios'].includes(String(req.body?.platform)) ? String(req.body.platform) : null
  if (!/^[0-9a-f-]{36}$/i.test(id) || !result) return res.status(400).json({ error: 'id and result required' })
  const db = supabaseAdmin()
  try {
    const { data: row, error } = await db.from('brand_app_requests').select('id, user_id, status, build_count').eq('id', id).maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ error: 'Not found' })
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = { last_build_at: now, updated_at: now }
    if (runUrl) patch.last_build_run_url = runUrl
    if (platform) patch.last_build_platform = platform
    if (result === 'started') { patch.build_count = (row.build_count || 0) + 1; if (row.status === 'requested') patch.status = 'building' }
    await db.from('brand_app_requests').update(patch).eq('id', id)
    if (patch.status) await addBrandEvent(db, { request_id: id, user_id: row.user_id, kind: 'status', status: 'building', actor: 'system' })
    await addBrandEvent(db, { request_id: id, user_id: row.user_id, kind: 'build', note: `${result}${platform ? ` (${platform})` : ''}${runUrl ? ` ${runUrl}` : ''}`, internal: true, actor: 'system' })
    return res.status(200).json({ ok: true })
  } catch (e) {
    return dbError(res, e, 'build-callback')
  }
}
