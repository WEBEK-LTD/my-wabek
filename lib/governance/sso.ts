// SSO for team members (#101) — OpenID Connect authorization-code flow with
// PKCE against the account's own identity provider (Google Workspace,
// Microsoft Entra ID or any OIDC issuer). The account registers its own OIDC
// app and enters the client id / secret; the secret is stored encrypted
// (lib/secret-box) and never returned.
//
// Redirect URI to register at the IdP: <app>/api/auth/sso/callback
//
// Sign-in only — nobody is created by SSO: the person must already be the
// account owner or an active team member (invited first). Server-side only.
import { createRemoteJWKSet, jwtVerify, type JWTPayload as JosePayload } from 'jose'
import { supabaseAdmin } from '../supabase'
import { safeFetch } from '../security'
import { encryptSecret, decryptSecret } from '../secret-box'
import { isLoginSuspended } from '../account-state'
import { appUrl } from './emails'
import { govSettings } from './settings'
import { authorizeUrl, checkIdClaims, emailDomain, hashState, newNonce, newPkce, newState, type SsoProvider } from './oidc-logic'

export const SSO_CALLBACK_PATH = '/api/auth/sso/callback'
export const ssoRedirectUri = () => appUrl(SSO_CALLBACK_PATH)
export const secretAad = (ownerId: string) => `governance_settings:${ownerId}:sso_client_secret`
export const sealClientSecret = (ownerId: string, secret: string) => encryptSecret(secret, secretAad(ownerId))

export class SsoError extends Error {
  constructor(public code: string, message?: string) { super(message || code) }
}

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }
const discoveryCache = new Map<string, { v: Discovery; exp: number }>()
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

/** The issuer's OpenID configuration (https only, public hosts only, cached an hour). */
export async function discover(issuer: string, opts: { strict?: boolean } = {}): Promise<Discovery> {
  const strict = opts.strict !== false
  const hit = strict ? discoveryCache.get(issuer) : undefined
  if (hit && hit.exp > Date.now()) return hit.v
  let r
  try {
    r = await safeFetch(`${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, { httpsOnly: true, timeoutMs: 8000, maxBytes: 256 * 1024 })
  } catch {
    throw new SsoError('sso_discovery')
  }
  if (r.status !== 200) throw new SsoError('sso_discovery')
  let d: Partial<Discovery>
  try { d = JSON.parse(r.body.toString('utf8')) } catch { throw new SsoError('sso_discovery') }
  const https = (u: unknown) => typeof u === 'string' && /^https:\/\//i.test(u)
  if (!https(d.authorization_endpoint) || !https(d.token_endpoint) || !https(d.jwks_uri) || typeof d.issuer !== 'string') throw new SsoError('sso_discovery')
  // Microsoft's metadata uses a {tenantid} template only on the multi-tenant endpoints, which are refused.
  if (strict && d.issuer.replace(/\/+$/, '') !== issuer.replace(/\/+$/, '')) throw new SsoError('sso_issuer')
  const v = d as Discovery
  if (strict) discoveryCache.set(issuer, { v, exp: Date.now() + 3600_000 })
  return v
}

/**
 * Microsoft Entra: a tenant entered as a domain (contoso.com) is served under
 * an issuer with the tenant id (…/<guid>/v2.0). Resolve it once when the
 * settings are saved so sign-ins validate against the exact issuer.
 * verify: Entra discovery `issuer` for a domain-named tenant is the GUID form.
 */
export async function canonicalIssuer(provider: SsoProvider, issuer: string): Promise<string> {
  if (provider !== 'microsoft') return issuer
  try {
    const d = await discover(issuer, { strict: false })
    return /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/i.test(d.issuer) ? d.issuer : issuer
  } catch {
    return issuer
  }
}

/** Finds who is signing in and the account whose IdP to use. */
async function accountFor(email: string): Promise<{ userId: string; ownerId: string } | null> {
  const db = supabaseAdmin()
  const { data: u } = await db.from('users').select('id, sub_account_of, is_active').eq('email', email).maybeSingle()
  if (!u || await isLoginSuspended(u)) return null
  return { userId: u.id, ownerId: u.sub_account_of || u.id }
}

/** Step 1: the URL to send the browser to. Errors are generic on purpose (no account probing). */
export async function startSso(email: string, redirectTo: string | null): Promise<string> {
  const addr = String(email || '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) throw new SsoError('sso_not_configured')
  const who = await accountFor(addr)
  if (!who) throw new SsoError('sso_not_configured')
  const s = await govSettings(who.ownerId)
  if (!s.sso_enabled || !s.sso_provider || !s.sso_issuer || !s.sso_client_id || !s.sso_client_secret_enc) throw new SsoError('sso_not_configured')
  if (s.sso_domains.length && !s.sso_domains.includes(emailDomain(addr))) throw new SsoError('sso_not_configured')
  const d = await discover(s.sso_issuer)
  const state = newState()
  const nonce = newNonce()
  const pkce = newPkce()
  const { error } = await supabaseAdmin().from('sso_login_states').insert({
    state_hash: hashState(state), user_id: who.ownerId, nonce, code_verifier: pkce.verifier,
    redirect_to: redirectTo, expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
  if (error) throw new SsoError('sso_unavailable', error.message)
  return authorizeUrl(d.authorization_endpoint, {
    clientId: s.sso_client_id, redirectUri: ssoRedirectUri(), state, nonce, challenge: pkce.challenge,
    provider: s.sso_provider as SsoProvider, loginHint: addr, domain: emailDomain(addr),
  })
}

/** Step 2: code → verified ID token → the local user to sign in. */
export async function finishSso(state: string, code: string): Promise<{ user: Record<string, unknown>; ownerId: string; redirectTo: string | null }> {
  const db = supabaseAdmin()
  const { data: st } = await db.from('sso_login_states').delete().eq('state_hash', hashState(state)).select('*')
  const row = (st || [])[0] as { user_id: string; nonce: string; code_verifier: string; redirect_to: string | null; expires_at: string } | undefined
  if (!row || new Date(row.expires_at) < new Date()) throw new SsoError('sso_state')
  const ownerId = row.user_id
  const s = await govSettings(ownerId)
  if (!s.sso_enabled || !s.sso_issuer || !s.sso_client_id || !s.sso_provider) throw new SsoError('sso_not_configured')
  const secret = decryptSecret(s.sso_client_secret_enc, secretAad(ownerId))
  if (!secret) throw new SsoError('sso_not_configured')
  const d = await discover(s.sso_issuer)

  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: ssoRedirectUri(),
    client_id: s.sso_client_id, client_secret: secret, code_verifier: row.code_verifier,
  })
  let tok: { id_token?: string }
  try {
    const r = await safeFetch(d.token_endpoint, {
      method: 'POST', httpsOnly: true, timeoutMs: 10000, maxBytes: 256 * 1024, maxRedirects: 0,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    })
    if (r.status !== 200) throw new Error(`token endpoint ${r.status}`)
    tok = JSON.parse(r.body.toString('utf8'))
  } catch (e) {
    console.error('[sso] token exchange failed:', e instanceof Error ? e.message : e)
    throw new SsoError('sso_failed')
  }
  if (typeof tok.id_token !== 'string') throw new SsoError('sso_failed')

  let jwks = jwksCache.get(d.jwks_uri)
  if (!jwks) { jwks = createRemoteJWKSet(new URL(d.jwks_uri)); jwksCache.set(d.jwks_uri, jwks) }
  let claims: JosePayload
  try {
    ;({ payload: claims } = await jwtVerify(tok.id_token, jwks, { issuer: s.sso_issuer, audience: s.sso_client_id, clockTolerance: 60 }))
  } catch {
    throw new SsoError('sso_token')
  }
  const checked = checkIdClaims(claims as Record<string, unknown>, {
    provider: s.sso_provider as SsoProvider, issuer: s.sso_issuer, clientId: s.sso_client_id, nonce: row.nonce, domains: s.sso_domains,
  })
  if (!checked.ok) throw new SsoError(checked.code)

  const { data: user } = await db.from('users').select('*').eq('email', checked.email).maybeSingle()
  if (!user) throw new SsoError('sso_no_member')
  // Only this account's owner or its active team members.
  if (user.id !== ownerId) {
    if (user.sub_account_of !== ownerId) throw new SsoError('sso_no_member')
    const { data: m } = await db.from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', user.id).eq('status', 'active').limit(1)
    if (!m?.length) throw new SsoError('sso_no_member')
  }
  if (await isLoginSuspended(user)) throw new SsoError('account_suspended')
  return { user: user as Record<string, unknown>, ownerId, redirectTo: row.redirect_to }
}

/** Removes expired sign-in states (cron). */
export async function purgeSsoStates(now = new Date()): Promise<void> {
  try { await supabaseAdmin().from('sso_login_states').delete().lt('expires_at', now.toISOString()) } catch { /* best effort */ }
}
