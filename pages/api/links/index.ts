import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { randomCode } from '@/lib/security'
import { rateLimitByKey, refuseOverPlanLimit } from '@/lib/middleware'
import { checkLinkDestination, LINK_REJECTION_MESSAGES } from '@/lib/link-safety'
import { v4 as uuidv4 } from 'uuid'
import { selectAll } from '@/lib/reports/server'

const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
// Per account: enough for any campaign workflow, too few for a spam run.
const CREATE_LIMIT = { maxRequests: 60, windowMs: 60 * 60 * 1000 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'links')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    try {
      return res.status(200).json({ links: await selectAll(db.from('tracked_links').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).order('id'), 5000) })
    } catch (e) {
      console.error('[links] list error:', (e as Error)?.message)
      return res.status(500).json({ error: 'Failed to load links' })
    }
  }

  if (req.method === 'POST') {
    const { title, campaign_id } = req.body || {}
    // Only public http(s) destinations: no javascript:/data:/file:, no
    // credentials in the URL, no other shorteners, no loops into /l/.
    const checked = checkLinkDestination(req.body?.original_url)
    if ('reason' in checked) return res.status(400).json({ error: LINK_REJECTION_MESSAGES[checked.reason], code: `link_${checked.reason}` })
    const original_url = checked.url
    if (!(await rateLimitByKey(res, `links:create:${user.userId}`, CREATE_LIMIT))) return

    if (campaign_id) {
      const { data: camp, error } = await db.from('campaigns').select('id')
        .eq('id', String(campaign_id)).eq('user_id', user.userId).maybeSingle()
      if (error) return res.status(500).json({ error: 'Failed to create link' })
      if (!camp) return res.status(400).json({ error: 'Campaign not found' })
    }

    if (await refuseOverPlanLimit(res, user.userId, 'links')) return

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'

    // short_code is UNIQUE — retry on the rare collision
    for (let attempt = 0; attempt < 5; attempt++) {
      const shortCode = randomCode(attempt < 3 ? 6 : 8, CODE_ALPHABET)
      const { data, error } = await db.from('tracked_links').insert({
        id: uuidv4(), user_id: user.userId,
        original_url, short_code: shortCode,
        title: typeof title === 'string' ? title.slice(0, 200) : null,
        campaign_id: campaign_id || null,
      }).select().single()

      if (!error) return res.status(201).json({ link: data, short_url: `${appUrl}/l/${shortCode}` })
      if (error.code !== '23505') {
        console.error('[links] create error:', error.message)
        return res.status(500).json({ error: 'Failed to create link' })
      }
    }
    return res.status(500).json({ error: 'Failed to create link' })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
