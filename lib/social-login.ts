// "Continue with Google / Facebook / GitHub", done by the site itself.
//
// A provider whose client ID and secret are saved in /admin/platform-keys signs people in
// here directly: the browser goes to the provider and comes back to /api/auth/oauth/callback.
// A provider without them still goes through the old Supabase project. Accounts are matched by
// their verified e-mail (findOrCreateOAuthUser), so the change is invisible to customers.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { OAuthProvider, SupabaseOAuthUser } from './auth'
import { platformKeys } from './platform-keys'
import { WA_API_VERSION } from './whatsapp'

export interface SocialClient { provider: OAuthProvider; id: string; secret: string; redirectUri: string }

const GRAPH = `https://graph.facebook.com/${WA_API_VERSION}`
const TIMEOUT = 8000

/** The app this provider signs in with, or null while its two keys are not both saved. */
export async function socialClient(provider: OAuthProvider, appUrl: string): Promise<SocialClient | null> {
  const p = `LOGIN_${provider.toUpperCase()}`, k = await platformKeys([`${p}_CLIENT_ID`, `${p}_CLIENT_SECRET`])
  const id = k[`${p}_CLIENT_ID`], secret = k[`${p}_CLIENT_SECRET`]
  return id && secret ? { provider, id, secret, redirectUri: `${appUrl.replace(/\/+$/, '')}/api/auth/oauth/callback` } : null
}

/** Where to send the browser, and what only this browser may know until it is back. */
export function startSocialLogin(c: SocialClient): { url: string; verifier: string; state: string } {
  const verifier = randomBytes(48).toString('base64url'), state = randomBytes(24).toString('base64url')
  const q = new URLSearchParams({ client_id: c.id, redirect_uri: c.redirectUri, response_type: 'code', state })
  if (c.provider !== 'facebook') {
    q.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'))
    q.set('code_challenge_method', 'S256')
  }
  q.set('scope', { google: 'openid email profile', facebook: 'email,public_profile', github: 'read:user user:email' }[c.provider])
  const at = {
    google: 'https://accounts.google.com/o/oauth2/v2/auth',
    facebook: `https://www.facebook.com/${WA_API_VERSION}/dialog/oauth`,
    github: 'https://github.com/login/oauth/authorize',
  }[c.provider]
  return { url: `${at}?${q}`, verifier, state }
}

export function sameState(sent: string | undefined, back: unknown): boolean {
  if (!sent || typeof back !== 'string') return false
  const a = Buffer.from(sent), b = Buffer.from(back)
  return a.length === b.length && timingSafeEqual(a, b)
}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(url: string, init: RequestInit = {}): Promise<Json> {
  const r = await fetch(url, { ...init, headers: { Accept: 'application/json', 'User-Agent': 'WABEK', ...init.headers }, signal: AbortSignal.timeout(TIMEOUT) })
  const j = await r.json().catch(() => null)
  // GitHub answers 200 with an error for a code it does not accept.
  if (!r.ok || !j || (!Array.isArray(j) && j.error)) {
    const e = (j as Json | null)?.error
    throw new Error(`${new URL(url).host} ${r.status} ${typeof e === 'string' ? e : e?.type || ''}`.trim())
  }
  return j
}

/** The code of the return trip → who signed in, in the shape findOrCreateOAuthUser reads. Throws when the provider refuses. */
export async function finishSocialLogin(c: SocialClient, code: string, verifier: string): Promise<SupabaseOAuthUser> {
  const form = new URLSearchParams({ client_id: c.id, client_secret: c.secret, code, redirect_uri: c.redirectUri, grant_type: 'authorization_code' })
  if (c.provider !== 'facebook') form.set('code_verifier', verifier)
  const at = { google: 'https://oauth2.googleapis.com/token', facebook: `${GRAPH}/oauth/access_token`, github: 'https://github.com/login/oauth/access_token' }[c.provider]
  const { access_token: token } = await call(at, { method: 'POST', body: form })
  if (typeof token !== 'string' || !token) throw new Error(`${c.provider}: no access token`)
  const auth = { Authorization: `Bearer ${token}` }

  let email = '', verified = false, name = '', avatar = ''
  if (c.provider === 'google') {
    const u = await call('https://openidconnect.googleapis.com/v1/userinfo', { headers: auth })
    email = String(u.email || ''); verified = u.email_verified === true || u.email_verified === 'true'
    name = String(u.name || ''); avatar = String(u.picture || '')
  } else if (c.provider === 'facebook') {
    const proof = createHmac('sha256', c.secret).update(token).digest('hex')
    const u = await call(`${GRAPH}/me?fields=id,name,email,picture.type(large)&appsecret_proof=${proof}`, { headers: auth })
    // Facebook only hands out an address its owner has confirmed.
    email = String(u.email || ''); verified = !!email
    name = String(u.name || ''); avatar = String(u.picture?.data?.url || '')
  } else {
    const [u, mails] = await Promise.all([call('https://api.github.com/user', { headers: auth }), call('https://api.github.com/user/emails', { headers: auth })])
    const own = (Array.isArray(mails) ? mails as Json[] : []).filter(m => m.verified === true && typeof m.email === 'string')
    const m = own.find(x => x.primary === true) || own[0]
    email = String(m?.email || ''); verified = !!m
    name = String(u.name || u.login || ''); avatar = String(u.avatar_url || '')
  }
  return {
    email: email || undefined,
    email_confirmed_at: verified ? new Date().toISOString() : undefined,
    app_metadata: { provider: c.provider },
    user_metadata: { ...(name ? { full_name: name } : {}), ...(avatar ? { avatar_url: avatar } : {}) },
  } as SupabaseOAuthUser
}
