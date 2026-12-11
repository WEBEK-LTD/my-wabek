import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { authRateLimitAsync, hitRateLimit } from '@/lib/middleware'
import { signState, verifyState } from '@/lib/security'
import { saveGov, govSettings } from '@/lib/governance/settings'
import { sendGovEmail, appUrl } from '@/lib/governance/emails'
import { audit } from '@/lib/governance/audit'

/**
 * Recovery path for an IP allow-list that locks the owner out (#101).
 * POST /api/governance/security/ip-recovery { email } → always { ok: true }
 *      Emails the ACCOUNT OWNER (only owners, never team members) a signed
 *      30-minute link. Nothing is revealed about whether the email exists.
 * GET  /api/governance/security/ip-recovery?token=… → turns the allow-list
 *      off and sends the browser to the sign-in page.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'POST') {
    if (!(await authRateLimitAsync(req, res))) return
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ''
    if (!email || !(await hitRateLimit(`ip-recovery:${email}`, 3, 60 * 60))) return res.status(200).json({ ok: true })
    try {
      const { data: u } = await supabaseAdmin().from('users').select('id, email, sub_account_of, is_active, language').eq('email', email).maybeSingle()
      if (u && !u.sub_account_of && u.is_active !== false && (await govSettings(u.id)).ip_allowlist_enabled) {
        const token = signState({ k: 'ip-recovery', u: u.id }, 30 * 60)
        await sendGovEmail('recovery', u.email, appUrl(`/api/governance/security/ip-recovery?token=${encodeURIComponent(token)}`), {}, u.language)
      }
    } catch (e) {
      console.error('[ip-recovery] error:', e)
    }
    return res.status(200).json({ ok: true })
  }
  if (req.method === 'GET') {
    const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/$/, '')
    const st = verifyState<{ k?: string; u?: string }>(req.query.token)
    if (!st || st.k !== 'ip-recovery' || typeof st.u !== 'string') return res.redirect(`${base}/auth/login?error=ip_recovery_invalid`)
    try {
      await saveGov(st.u, { ip_allowlist_enabled: false })
      await audit(req, { userId: st.u, email: '' }, st.u, { action: 'disable', entity_type: 'security', entity_id: 'ip_allowlist', summary: 'IP allow-list turned off by email recovery link' })
    } catch (e) {
      console.error('[ip-recovery] disable failed:', e)
      return res.redirect(`${base}/auth/login?error=ip_recovery_invalid`)
    }
    return res.redirect(`${base}/auth/login?notice=ip_recovery_done`)
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
