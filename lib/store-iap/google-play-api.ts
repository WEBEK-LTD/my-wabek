// Google Play Developer API client (subscriptions v2), with no SDK dependency:
// a service-account JWT (RS256, node:crypto) is exchanged for an OAuth token,
// then plain fetch calls to androidpublisher v3.
//
// Credential: GOOGLE_PLAY_SERVICE_ACCOUNT_JSON — the service account's JSON key,
// a platform key (Admin → Platform keys → Google Play: pasted there and sealed
// like the other keys, with the env var as fallback; lib/platform-keys.ts).
// The account needs "View financial data" and "Manage orders and subscriptions"
// in Play Console → Users and permissions.
import { createSign } from 'crypto'
import { platformKey } from '../platform-keys'
import { APP_PACKAGE } from './products'

export const GOOGLE_PLAY_PACKAGE = process.env.GOOGLE_PLAY_PACKAGE_NAME || APP_PACKAGE
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications'

export class GooglePlayError extends Error {
  constructor(message: string, public status = 400, public code = 'google_play_error') { super(message) }
}

interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

export const GOOGLE_PLAY_KEY = 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'

/** Parse a service-account JSON key (plain or base64); null when unusable. */
export function serviceAccount(raw: string | null | undefined): ServiceAccount | null {
  if (!raw || !raw.trim()) return null
  try {
    // Netlify UI values sometimes arrive base64-encoded; accept both.
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
    const j = JSON.parse(text) as Partial<ServiceAccount>
    if (!j.client_email || !j.private_key) return null
    return { client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, '\n'), token_uri: j.token_uri }
  } catch {
    return null
  }
}

/** The configured service account: Admin → Platform keys, else the env var. */
export async function currentServiceAccount(): Promise<ServiceAccount | null> {
  return serviceAccount(await platformKey(GOOGLE_PLAY_KEY))
}

export async function googlePlayConfigured(): Promise<boolean> {
  return !!(await currentServiceAccount())
}

const b64url = (v: Buffer | string) => Buffer.from(v).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

/** Signed JWT assertion for the OAuth 2.0 JWT-bearer grant. */
export function signAssertion(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${claims}`)
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`
}

let cached: { token: string; exp: number; who: string } | null = null

async function accessToken(fetchImpl: typeof fetch): Promise<string> {
  const sa = await currentServiceAccount()
  if (!sa) throw new GooglePlayError('Google Play billing is not configured', 503, 'google_play_not_configured')
  if (cached && cached.who === sa.client_email && cached.exp - 60_000 > Date.now()) return cached.token
  const r = await fetchImpl(sa.token_uri || TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signAssertion(sa) }).toString(),
  })
  const j = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string }
  if (!r.ok || !j.access_token) {
    console.error('[google-play] OAuth token request failed:', r.status, j.error || '')
    throw new GooglePlayError('Could not authenticate with Google Play', 502, 'google_play_auth_failed')
  }
  cached = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000, who: sa.client_email }
  return j.access_token
}

/** For tests. */
export function resetGooglePlayTokenCache() { cached = null }

// ── subscriptionsv2 ───────────────────────────────────────────────────────────

export type SubscriptionStateV2 =
  | 'SUBSCRIPTION_STATE_UNSPECIFIED' | 'SUBSCRIPTION_STATE_PENDING' | 'SUBSCRIPTION_STATE_ACTIVE'
  | 'SUBSCRIPTION_STATE_PAUSED' | 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' | 'SUBSCRIPTION_STATE_ON_HOLD'
  | 'SUBSCRIPTION_STATE_CANCELED' | 'SUBSCRIPTION_STATE_EXPIRED' | 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED'

export interface SubscriptionLineItemV2 {
  productId: string
  expiryTime?: string
  autoRenewingPlan?: { autoRenewEnabled?: boolean } | null
  prepaidPlan?: Record<string, unknown> | null
  offerDetails?: { basePlanId?: string; offerId?: string; offerTags?: string[] } | null
  /** Newer API versions: the phase the line item is in (freeTrial, introductoryPrice, basePrice…). */
  offerPhase?: { freeTrial?: unknown; introductoryPrice?: unknown; basePrice?: unknown; prorationPeriod?: unknown } | null
  /** On the current item after a plan change that starts at the next renewal: the product that replaces it. */
  deferredItemReplacement?: { productId?: string } | null
}

export interface SubscriptionPurchaseV2 {
  kind?: string
  regionCode?: string
  startTime?: string
  subscriptionState: SubscriptionStateV2
  latestOrderId?: string
  linkedPurchaseToken?: string
  acknowledgementState?: 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED' | 'ACKNOWLEDGEMENT_STATE_PENDING' | 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string; obfuscatedExternalProfileId?: string } | null
  testPurchase?: Record<string, unknown> | null
  canceledStateContext?: Record<string, unknown> | null
  pausedStateContext?: { autoResumeTime?: string } | null
  lineItems?: SubscriptionLineItemV2[]
}

const TOKEN_RE = /^[A-Za-z0-9._:\-]{10,1000}$/
export function isPlausiblePurchaseToken(t: unknown): t is string {
  return typeof t === 'string' && TOKEN_RE.test(t)
}

export async function getSubscriptionV2(purchaseToken: string, fetchImpl: typeof fetch = fetch): Promise<SubscriptionPurchaseV2> {
  if (!isPlausiblePurchaseToken(purchaseToken)) throw new GooglePlayError('Malformed purchase token')
  const token = await accessToken(fetchImpl)
  const r = await fetchImpl(`${API}/${encodeURIComponent(GOOGLE_PLAY_PACKAGE)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (r.status === 404 || r.status === 410) throw new GooglePlayError('Purchase not found', 404, 'purchase_not_found')
  if (r.status === 400) throw new GooglePlayError('Invalid purchase token', 400, 'invalid_purchase_token')
  if (r.status === 401 || r.status === 403) {
    console.error('[google-play] subscriptionsv2.get refused:', r.status)
    throw new GooglePlayError('The service account cannot read this app\'s purchases', 502, 'google_play_forbidden')
  }
  if (!r.ok) throw new GooglePlayError(`Google Play error ${r.status}`, 502, 'google_play_unavailable')
  return await r.json() as SubscriptionPurchaseV2
}

/** Acknowledge a subscription purchase (Google refunds unacknowledged purchases after 3 days). */
export async function acknowledgeSubscription(productId: string, purchaseToken: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const token = await accessToken(fetchImpl)
  const r = await fetchImpl(
    `${API}/${encodeURIComponent(GOOGLE_PLAY_PACKAGE)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' },
  )
  // 400 "already acknowledged" is fine.
  if (!r.ok && r.status !== 400) throw new GooglePlayError(`Acknowledge failed (${r.status})`, 502, 'google_play_ack_failed')
}

/** Admin → Platform keys → Test: the key works and can read this app's Play subscriptions. */
export async function testGooglePlayAccess(fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; code: string }> {
  if (!(await currentServiceAccount())) return { ok: false, code: 'missing_keys' }
  let token: string
  try { token = await accessToken(fetchImpl) } catch { return { ok: false, code: 'rejected' } }
  const r = await fetchImpl(`${API}/${encodeURIComponent(GOOGLE_PLAY_PACKAGE)}/subscriptions?pageSize=1`, { headers: { Authorization: `Bearer ${token}` } })
  if (r.ok) return { ok: true, code: 'play_ok' }
  if (r.status === 401 || r.status === 403 || r.status === 404) return { ok: false, code: 'play_no_access' }
  return { ok: false, code: `http_${r.status}` }
}
