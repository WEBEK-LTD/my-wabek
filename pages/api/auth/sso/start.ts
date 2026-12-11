import type { NextApiRequest, NextApiResponse } from 'next'
import { authRateLimitAsync, hitRateLimit } from '@/lib/middleware'
import { appendSetCookie } from '@/lib/auth'
import { safeRedirectPath } from '@/lib/auth-flows'
import { SsoError, startSso } from '@/lib/governance/sso'

// POST /api/auth/sso/start { email, redirect? } → { url }
// Starts an OpenID Connect sign-in with the identity provider of the account
// this email belongs to (governance #101). The state is bound to this browser
// by an HttpOnly cookie, so a callback link cannot sign someone else in.
// Unknown emails / accounts without SSO all get the same answer.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ''
  if (!email || !(await hitRateLimit(`sso-start:${email}`, 10, 15 * 60))) {
    return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
  }
  try {
    const url = await startSso(email, safeRedirectPath(req.body?.redirect, '/dashboard'))
    const state = new URL(url).searchParams.get('state') || ''
    appendSetCookie(res, `wabek_sso=${state}; HttpOnly; Path=/api/auth/sso; Max-Age=600; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
    return res.status(200).json({ url })
  } catch (e) {
    const code = e instanceof SsoError ? e.code : 'sso_unavailable'
    if (!(e instanceof SsoError)) console.error('[sso/start] error:', e)
    const status = code === 'sso_not_configured' ? 404 : code === 'sso_discovery' ? 502 : 500
    return res.status(status).json({ error: code === 'sso_not_configured' ? 'Single sign-on is not set up for this email.' : 'Single sign-on is unavailable right now. Try again later.', code })
  }
}
