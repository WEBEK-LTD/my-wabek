import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail } from '@/lib/growth/api'
import { AUTO_KINDS, DEFAULT_CONFIG, sanitizeConfig } from '@/lib/growth/auto-campaigns'
import { customerRowsInAccess, recordAccess } from '@/lib/governance/scope'

// GET /api/growth/auto-campaigns — the three campaigns (stored or default) with 30-day results.
// run_state: 'sending', or why nobody can get a message (a reason of lib/message-logs/reasons.ts), or null.

/** A run that is open goes on after 5 minutes at the latest (the runner's tick). */
const SENDING_MS = 10 * 60_000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_auto_campaigns' })
  if (!ctx) return
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  try {
    const access = await recordAccess(ctx.user)
    const [{ data: rows, error }, { data: recent }] = await Promise.all([
      db.from('auto_campaigns').select('*').eq('user_id', ctx.ownerId),
      db.from('auto_campaign_sends').select('id, campaign_id, contact_id, phone, status, error, created_at').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(access.limited ? 500 : 50),
    ])
    if (error) throw error
    const last30 = async (id: string | undefined, status: string) => {
      if (!id) return 0
      const { count, error } = await db.from('auto_campaign_sends').select('id', { count: 'exact', head: true }).eq('campaign_id', id).eq('status', status).gte('created_at', since)
      if (error) throw error
      return count || 0
    }
    const campaigns = await Promise.all(AUTO_KINDS.map(async kind => {
      const row = (rows || []).find(r => r.kind === kind)
      const [sent_30d, failed_30d] = await Promise.all([last30(row?.id, 'sent'), last30(row?.id, 'failed')])
      const open = ['running', 'more'].includes(row?.run_state)
      return {
        kind, id: row?.id || null, enabled: !!row?.enabled, config: row ? sanitizeConfig(kind, row.config) : DEFAULT_CONFIG[kind],
        last_run_at: row?.last_run_at || null, last_run_sent: row?.last_run_sent || 0,
        run_state: !open ? row?.run_state || null : Date.now() - Date.parse(row.last_run_at) < SENDING_MS ? 'sending' : null,
        sent_30d, failed_30d,
      }
    }))
    const kindOf = new Map((rows || []).map(r => [r.id, r.kind]))
    return res.status(200).json({ campaigns, recent: (await customerRowsInAccess(access, recent || [])).slice(0, 50).map(({ contact_id: _, ...r }) => ({ ...r, kind: kindOf.get(r.campaign_id) || null })) })
  } catch (e) {
    return dbFail(res, e, 'load automatic campaigns')
  }
}
