// Authentication of Google Play RTDN pushes (Cloud Pub/Sub push subscription).
//
// Primary: Pub/Sub OIDC push auth. Pub/Sub signs a Google ID token for the
// push subscription's service account and sends it as
// `Authorization: Bearer <jwt>`. We verify it against Google's public keys
// (https://www.googleapis.com/oauth2/v3/certs, cached by jose):
//   issuer   accounts.google.com
//   audience the endpoint URL (GOOGLE_PLAY_RTDN_AUDIENCE, default
//            https://waabek.com/api/billing/google-notifications)
//   email    the configured service account (GOOGLE_PLAY_RTDN_SA_EMAIL, default
//            the client_email of the Google Play service-account key), email_verified
// No shared secret is needed: scripts/play-billing-setup.mjs creates the push
// subscription with oidcToken { serviceAccountEmail: <that account>, audience }.
//
// Fallback: `?token=<GOOGLE_PLAY_RTDN_TOKEN>` (constant-time compare) for a push
// subscription created without OIDC — e.g. when the organisation forbids a
// service account from minting tokens for itself.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { currentServiceAccount } from './google-play-api'
import { tokenMatches } from './google-state'

export const RTDN_DEFAULT_AUDIENCE = 'https://waabek.com/api/billing/google-notifications'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

let googleJwks: JWTVerifyGetKey | null = null
function jwks(): JWTVerifyGetKey {
  if (!googleJwks) googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
  return googleJwks
}

export type PushAuth = { ok: true; method: 'oidc' | 'token' } | { ok: false; reason: string }

export async function verifyRtdnPush(p: {
  authorization?: string | string[] | null
  token?: unknown
  audience?: string
  expectedEmail?: string | null
  sharedToken?: string | null
  keys?: JWTVerifyGetKey
}): Promise<PushAuth> {
  const header = Array.isArray(p.authorization) ? p.authorization[0] : p.authorization
  const bearer = typeof header === 'string' && /^Bearer\s+(.+)$/i.exec(header)?.[1]
  if (bearer) {
    const audience = p.audience || process.env.GOOGLE_PLAY_RTDN_AUDIENCE || RTDN_DEFAULT_AUDIENCE
    const expected = (p.expectedEmail !== undefined ? p.expectedEmail : process.env.GOOGLE_PLAY_RTDN_SA_EMAIL || (await currentServiceAccount())?.client_email || null)?.toLowerCase()
    if (!expected) return { ok: false, reason: 'no_service_account' }
    try {
      const { payload } = await jwtVerify(bearer, p.keys || jwks(), { issuer: GOOGLE_ISSUERS, audience, algorithms: ['RS256'] })
      if (String(payload.email || '').toLowerCase() !== expected || payload.email_verified !== true) return { ok: false, reason: 'wrong_account' }
      return { ok: true, method: 'oidc' }
    } catch (e) {
      return { ok: false, reason: `invalid_jwt:${(e as { code?: string })?.code || 'error'}` }
    }
  }
  const shared = p.sharedToken !== undefined ? p.sharedToken : process.env.GOOGLE_PLAY_RTDN_TOKEN
  if (shared && tokenMatches(p.token, shared)) return { ok: true, method: 'token' }
  return { ok: false, reason: 'missing_credentials' }
}
