import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitByKey } from '@/lib/middleware'
import { accountRange, syncMetaAds } from '@/lib/crm-qw/reports'
import { actorOf, audit, dbError, loadSettings, openSecret, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'

// POST /api/crm/ads/meta-sync { days | from, to } → ad names, campaigns and daily spend from the Meta Marketing API
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const db = supabaseAdmin()
  try {
    if (!(await qwPlan(user.userId)).features.allow_ads_attribution) return res.status(403).json(upgradeError('allow_ads_attribution'))
    if (!(await rateLimitByKey(res, `crm:meta-sync:${user.userId}`, { maxRequests: 6, windowMs: 10 * 60 * 1000 }))) return
    const s = await loadSettings(db, user.userId)
    const token = openSecret(user.userId, 'meta_ads_token', s.raw?.meta_ads_token_enc)
    if (!token || !s.meta.ad_account_id) return res.status(400).json({ error: 'Connect your Meta ads account first', code: 'meta_not_connected' })
    const { from, to } = await accountRange(db, user.userId, req.body || {})
    try {
      const r = await syncMetaAds(db, user.userId, { token, adAccountId: s.meta.ad_account_id, from, to, actorId: actorOf(user).actorId })
      await audit(db, { userId: user.userId, entity: 'cost', action: 'meta_synced', detail: { from, to, ...r }, ...actorOf(user) })
      return res.status(200).json({ ok: true, ...r })
    } catch (e: unknown) {
      const err = e as { response?: { status?: number; data?: { error?: { message?: string; code?: number } } }; message?: string }
      if (err.response) {
        const code = err.response.data?.error?.code
        return res.status(400).json({ error: err.response.data?.error?.message || 'Meta refused the request', code: code === 190 ? 'meta_token_invalid' : 'meta_error' })
      }
      if (err.message === 'invalid_ad_account') return res.status(400).json({ error: 'Invalid ad account id', code: 'meta_account_invalid' })
      throw e
    }
  } catch (e) {
    return dbError(res, e, 'meta sync')
  }
}
