import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyWixInstance, getWixInstanceParam, linkWixInstance, wixAppConfigured } from '@/lib/wix-auth'

// WABEK user clicks "Connect Wix" → we save the link between user and Wix instance
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'integrations')
  if (!user) return

  if (req.method === 'GET') {
    const db = supabaseAdmin()

    // Get all links for this user
    const { data: links } = await db
      .from('wix_user_links')
      .select('user_id, wix_instance_id, connected_at')
      .eq('user_id', user.userId)

    if (!links?.length) return res.status(200).json({ connections: [] })

    // Manually join wix_installations (no FK exists → PostgREST can't do it automatically)
    const instanceIds = links.map(l => l.wix_instance_id)
    // '*': status / removed_at exist only after migration 034
    const { data: installations } = await db
      .from('wix_installations')
      .select('*')
      .in('wix_instance_id', instanceIds)

    const installMap = Object.fromEntries((installations || []).map(i => [i.wix_instance_id, {
      wix_instance_id: i.wix_instance_id, site_name: i.site_name, site_url: i.site_url, installed_at: i.installed_at,
      status: i.status || 'active', removed_at: i.removed_at || null,
    }]))

    const connections = links.map(link => ({
      ...link,
      wix_installations: installMap[link.wix_instance_id] || null,
    }))

    return res.status(200).json({ connections })
  }

  if (req.method === 'POST') {
    // Only the ACCOUNT OWNER links a store (a link lets that Wix site act on
    // the account; a team member's link would outlive their membership).
    if (user.actualUserId) return res.status(403).json({ error: 'Only the account owner can link a Wix store', code: 'owner_only' })
    // Proof of the store is a SIGNED Wix instance; a bare wix_instance_id is not accepted
    if (!wixAppConfigured(res)) return
    const wix = verifyWixInstance(getWixInstanceParam(req))
    if (!wix) return res.status(400).json({ error: 'A valid Wix session is required. Please open the app from your Wix dashboard.' })

    const result = await linkWixInstance(user.userId, wix.instanceId, { linkedBy: user.userId })
    if (result === 'taken') return res.status(409).json({ error: 'This Wix store is already linked to another account' })
    return res.status(200).json({ success: true })
  }

  if (req.method === 'DELETE') {
    const { wix_instance_id } = req.body || {}
    if (!wix_instance_id || typeof wix_instance_id !== 'string') return res.status(400).json({ error: 'wix_instance_id required' })
    const db = supabaseAdmin()
    await db.from('wix_user_links')
      .delete()
      .eq('user_id', user.userId)
      .eq('wix_instance_id', wix_instance_id)

    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
