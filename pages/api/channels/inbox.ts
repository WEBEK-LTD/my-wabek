import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getChPlan } from '@/lib/channels/plan'
import { isMissingDbObject } from '@/lib/db-compat'
import { CHANNEL_LIMITS } from '@/lib/channels/types'

// GET /api/channels/inbox — what the inbox needs to show the channel filter and
// badges: the account's connected channel accounts (no secrets) and the
// composer limits per channel. `enabled` is false without the plan feature or
// before migration 250 (the inbox then stays WhatsApp-only).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  res.setHeader('Cache-Control', 'no-store')
  let enabled = false
  try { enabled = (await getChPlan(user.userId)).features.allow_omnichannel } catch { enabled = false }
  const { data, error } = await supabaseAdmin().from('channel_accounts')
    .select('id, channel, provider, name, status, config').eq('user_id', user.userId).order('created_at', { ascending: true })
  if (error && !isMissingDbObject(error)) console.error('[channels/inbox]', error.message)
  const accounts = (error ? [] : data || []).map(a => ({
    id: a.id, channel: a.channel, provider: a.provider, name: a.name, status: a.status,
    username: (a.config as Record<string, unknown>)?.username || null,
  }))
  return res.status(200).json({ enabled, accounts, limits: CHANNEL_LIMITS })
}
