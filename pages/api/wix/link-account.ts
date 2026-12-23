import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { createWixLinkCode, getLinkedUserId, getWixInstanceParam, magicLinkAllowed, verifyWixInstance, wixAppConfigured } from '@/lib/wix-auth'
import { planCameFromWix } from '@/lib/wix-plan'

// "Link my existing WABEK account" on the Wix app page. The SIGNED Wix instance
// proves the store; the answer is an address with a one-time code that the owner of
// the WABEK account opens and confirms (/dashboard/wix, POST /api/wix/connect).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  if (!wixAppConfigured(res)) return
  const wix = verifyWixInstance(getWixInstanceParam(req))
  if (!wix) return res.status(401).json({ error: 'Invalid or expired Wix session. Please reopen the app from your Wix dashboard.', code: 'wix_session' })

  // A store moves only away from the account the Wix app made for it, and only by the site's owner.
  const current = await getLinkedUserId(wix.instanceId)
  if (current) {
    if (!(await magicLinkAllowed(current, wix))) {
      return res.status(409).json({ error: 'This store is already linked to a WABEK account. Disconnect it there first.', code: 'wix_taken' })
    }
    if (await planCameFromWix(supabaseAdmin(), current, wix.instanceId)) {
      return res.status(409).json({ error: 'This store has a plan bought on Wix. Contact support to move it to another account.', code: 'wix_plan' })
    }
  }

  const code = await createWixLinkCode(wix.instanceId, current)
  if (!code) return res.status(500).json({ error: 'Could not start linking. Please try again.', code: 'server_error' })
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/$/, '')
  return res.status(200).json({ url: `${appUrl}/dashboard/wix?link=${code}` })
}
