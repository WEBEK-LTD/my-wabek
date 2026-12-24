import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = ['queued', 'sending', 'sent', 'failed', 'bounced', 'complained', 'unsubscribed', 'skipped']

/** GET ?status=&page= → { recipients, total, page, has_more } (50 per page) */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing' })
  if (!ctx) return
  const page = Math.min(Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1), 2000)
  const status = typeof req.query.status === 'string' && STATUSES.includes(req.query.status) ? req.query.status : null
  const opened = req.query.filter === 'opened', clicked = req.query.filter === 'clicked'
  try {
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(ctx.db.from('email_mkt_recipients')
      .select(innerContact('id, email, name, status, sent_at, opened_at, open_count, clicked_at, click_count, unsubscribed_at, bounced_at, error, error_code, contact_id', access), { count: 'exact' })
      .eq('user_id', ctx.ownerId).eq('campaign_id', id), access)
    if (status) q = q.eq('status', status)
    if (opened) q = q.not('opened_at', 'is', null)
    if (clicked) q = q.not('clicked_at', 'is', null)
    const { data, error, count } = await q.order('created_at', { ascending: true }).order('id').range((page - 1) * 50, page * 50 - 1)
    if (error) throw error
    return res.status(200).json({ recipients: data || [], total: count || 0, page, has_more: (count || 0) > page * 50 })
  } catch (e) { return chDbError(res, e, 'recipients') }
}
