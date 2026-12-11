// SSO for team members (#101) — OpenID Connect, the pure part: provider
// presets, issuer validation, authorize URL, PKCE and ID-token claim checks.
// Signature verification of the ID token happens in lib/governance/sso.ts
// (jose + the issuer's JWKS from its discovery document).
import { createHash, randomBytes } from 'crypto'

export type SsoProvider = 'google' | 'microsoft' | 'oidc'
export const SSO_PROVIDERS: readonly SsoProvider[] = ['google', 'microsoft', 'oidc']

export const GOOGLE_ISSUER = 'https://accounts.google.com'

/**
 * The issuer to use for a provider. Google Workspace: Google's issuer (the
 * workspace is pinned by the `hd` claim). Microsoft Entra: the tenant's v2.0
 * issuer (`tenant` = directory id or a verified domain). Generic: as given.
 * null when the input is not usable.
 */
export function issuerFor(provider: SsoProvider, input: { issuer?: string | null; tenant?: string | null }): string | null {
  if (provider === 'google') return GOOGLE_ISSUER
  if (provider === 'microsoft') {
    const t = String(input.tenant || '').trim()
    // Multi-tenant endpoints (common / organizations / consumers) are refused:
    // only one directory may sign in to an account.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t) && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) return null
    return `https://login.microsoftonline.com/${t.toLowerCase()}/v2.0`
  }
  const raw = String(input.issuer || '').trim().replace(/\/+$/, '')
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null
    return raw
  } catch {
    return null
  }
}

/** Microsoft: the tenant part of a stored issuer (for the settings form). */
export function tenantFromIssuer(issuer: string | null | undefined): string | null {
  const m = String(issuer || '').match(/^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0$/)
  return m ? m[1] : null
}

/** Lower-case email domains, deduplicated; null when one is invalid. */
export function normalizeDomains(input: unknown): string[] | null {
  const arr = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,;]+/) : []
  const out = new Set<string>()
  for (const v of arr) {
    const d = String(v ?? '').trim().toLowerCase().replace(/^@/, '')
    if (!d) continue
    if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) return null
    out.add(d)
  }
  return out.size > 20 ? null : [...out]
}

export const emailDomain = (email: string) => String(email || '').trim().toLowerCase().split('@')[1] || ''

export interface Pkce { verifier: string; challenge: string }

export function newPkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

export const newNonce = () => randomBytes(16).toString('base64url')
export const newState = () => randomBytes(24).toString('base64url')
export const hashState = (s: string) => createHash('sha256').update(`wabek-sso:${s}`).digest('hex')

export function authorizeUrl(endpoint: string, p: {
  clientId: string; redirectUri: string; state: string; nonce: string; challenge: string
  provider: SsoProvider; loginHint?: string | null; domain?: string | null
}): string {
  const u = new URL(endpoint)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('client_id', p.clientId)
  u.searchParams.set('redirect_uri', p.redirectUri)
  u.searchParams.set('scope', 'openid email profile')
  u.searchParams.set('state', p.state)
  u.searchParams.set('nonce', p.nonce)
  u.searchParams.set('code_challenge', p.challenge)
  u.searchParams.set('code_challenge_method', 'S256')
  u.searchParams.set('prompt', 'select_account')
  if (p.loginHint) u.searchParams.set('login_hint', p.loginHint)
  // Google: preselect the Workspace domain (the hd claim is still checked).
  if (p.provider === 'google' && p.domain) u.searchParams.set('hd', p.domain)
  return u.toString()
}

export interface IdClaims {
  iss?: unknown; aud?: unknown; nonce?: unknown; email?: unknown; email_verified?: unknown
  preferred_username?: unknown; upn?: unknown; hd?: unknown; tid?: unknown
}

/**
 * Checks the (already signature-verified) ID token claims. Returns the
 * person's email or an error code.
 */
export function checkIdClaims(c: IdClaims, expect: {
  provider: SsoProvider; issuer: string; clientId: string; nonce: string; domains: readonly string[]
}): { ok: true; email: string } | { ok: false; code: string } {
  if (String(c.iss || '').replace(/\/+$/, '') !== expect.issuer.replace(/\/+$/, '')) return { ok: false, code: 'sso_issuer' }
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (!aud.includes(expect.clientId)) return { ok: false, code: 'sso_audience' }
  if (typeof c.nonce !== 'string' || c.nonce !== expect.nonce) return { ok: false, code: 'sso_nonce' }
  // Microsoft puts the sign-in name in preferred_username / upn; `email` is optional there.
  const raw = typeof c.email === 'string' && c.email ? c.email
    : expect.provider === 'microsoft' ? String(c.preferred_username || c.upn || '') : ''
  const email = raw.trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, code: 'sso_no_email' }
  // Google and generic issuers must say the address is verified. Entra
  // addresses belong to the tenant pinned by the issuer.
  if (expect.provider !== 'microsoft' && c.email_verified !== true && c.email_verified !== 'true') return { ok: false, code: 'sso_unverified' }
  const domain = emailDomain(email)
  if (expect.domains.length && !expect.domains.includes(domain)) return { ok: false, code: 'sso_domain' }
  if (expect.provider === 'google') {
    const hd = String(c.hd || '').toLowerCase()
    // Only Workspace accounts (hd set) of an allowed domain — never a personal gmail.com.
    if (!hd || (expect.domains.length ? !expect.domains.includes(hd) : hd !== domain)) return { ok: false, code: 'sso_domain' }
  }
  return { ok: true, email }
}
