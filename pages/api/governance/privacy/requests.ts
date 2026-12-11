import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, govFail, requireGov } from '@/lib/governance/server'

// GET /api/governance/privacy/requests → { requests, people } (latest 200 data subject requests)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', methods: ['GET'] })
  if (!c) return
  try {
    const { data, error } = await supabaseAdmin().from('privacy_requests').select('id, contact_id, contact_label, kind, status, details, requested_by, created_at')
      .eq('user_id', c.ownerId).order('created_at', { ascending: false }).limit(200)
    if (error) return govFail(res, 'privacy.requests', error)
    return res.status(200).json({ requests: data || [], people: await accountPeople(c.ownerId) })
  } catch (e) {
    return govFail(res, 'privacy.requests', e)
  }
}
