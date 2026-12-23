import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { findInvite, inviteDiscount, invitePlanId, inviteTrialDays } from '@/lib/reseller-invites'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  const db = supabaseAdmin()
  const found = await findInvite(db, req.query.code)
  if (!found.invite) {
    const [status, error] = found.problem === 'expired' ? [410, 'This invite has expired']
      : found.problem === 'used_up' ? [410, 'This invite has reached its limit'] : [404, 'Invalid or expired invite code']
    return res.status(status as number).json({ error })
  }
  const invite = found.invite
  const { data: reseller } = await db.from('users').select('name').eq('id', invite.reseller_id).maybeSingle()

  const discount = await inviteDiscount(db, invite).catch(() => 0) // never promise what may not be given

  // Get white label settings for this reseller
  const { data: wl } = await db.from('white_label_settings').select('brand_name, brand_logo, brand_color').eq('user_id', invite.reseller_id).maybeSingle()

  return res.status(200).json({
    valid: true,
    invite: {
      code: invite.code,
      reseller_name: wl?.brand_name || reseller?.name,
      reseller_logo: wl?.brand_logo,
      reseller_color: wl?.brand_color,
      trial_days: inviteTrialDays(invite),
      discount_pct: discount,
      plan: invitePlanId(invite) ? { custom_name: invite.reseller_plan?.custom_name, base_plan: { name: invite.reseller_plan?.base_plan?.name } } : null,
    }
  })
}
