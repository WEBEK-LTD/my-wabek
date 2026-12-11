import type { NextApiRequest, NextApiResponse } from 'next'
import { appendSetCookie } from '@/lib/auth'
import { completeSignIn, safeRedirectPath, type FlowUser } from '@/lib/auth-flows'
import { safeEqual } from '@/lib/security'
import { SsoError, finishSso } from '@/lib/governance/sso'
import { signInGuard } from '@/lib/governance/login-guard'
import { audit } from '@/lib/governance/audit'

// GET /api/auth/sso/callback?code&state — the identity provider sends the
// browser back here. Session in the HttpOnly cookie, then /auth/oauth-success.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/$/, '')
  const fail = (c: string) => res.redirect(`${appUrl}/auth/login?error=${encodeURIComponent(c)}`)
  const cookieState = req.cookies?.['wabek_sso'] || ''
  appendSetCookie(res, `wabek_sso=; HttpOnly; Path=/api/auth/sso; Max-Age=0; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
  const { code, state, error } = req.query
  if (error) return fail('sso_cancelled')
  if (typeof code !== 'string' || typeof state !== 'string' || !code || code.length > 4096 || state.length > 128) return fail('sso_failed')
  if (!cookieState || !safeEqual(cookieState, state)) return fail('sso_state')
  try {
    const r = await finishSso(state, code)
    const user = r.user as unknown as FlowUser
    const blocked = await signInGuard(req, user, 'sso')
    if (blocked) return fail(String(blocked.body.code || 'sso_failed'))
    await completeSignIn(req, res, user, 'login_sso')
    await audit(req, { userId: r.ownerId, actualUserId: user.id === r.ownerId ? undefined : user.id, email: user.email }, r.ownerId, { action: 'login', entity_type: 'session', summary: 'SSO' })
    const to = safeRedirectPath(r.redirectTo, '/dashboard')
    return res.redirect(`${appUrl}/auth/oauth-success${to !== '/dashboard' ? `?redirect=${encodeURIComponent(to)}` : ''}`)
  } catch (e) {
    if (!(e instanceof SsoError)) console.error('[sso/callback] error:', e)
    return fail(e instanceof SsoError ? e.code : 'sso_failed')
  }
}
