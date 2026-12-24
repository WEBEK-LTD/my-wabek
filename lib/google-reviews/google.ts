// Google Business Profile — OAuth + the REST calls used by reviews monitoring.
// Server-side only.
//
// OAuth 2.0 web-server flow (offline access, prompt=consent) with scope
// https://www.googleapis.com/auth/business.manage (+ openid email to show the
// connected Google account). Platform keys (/admin/platform-keys, else env; a Google Cloud OAuth client of
// WABEK with the Business Profile APIs enabled and API access approved):
//   GOOGLE_BUSINESS_CLIENT_ID, GOOGLE_BUSINESS_CLIENT_SECRET
// Redirect URI: <app>/api/google-reviews/callback
// The refresh token is sealed with lib/secret-box (aad google_review_connections:<user_id>).
//
// Endpoints (Google's documented REST APIs):
//   accounts   GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts
//   locations  GET https://mybusinessbusinessinformation.googleapis.com/v1/{account}/locations?readMask=…
//   reviews    GET https://mybusiness.googleapis.com/v4/{account}/{location}/reviews
//   reply      PUT / DELETE https://mybusiness.googleapis.com/v4/{account}/{location}/reviews/{reviewId}/reply
import axios from 'axios'
import { platformKeys } from '@/lib/platform-keys'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'
import { formatAddress, needMorePages, type ApiReview } from './core'

export const GBP_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/business.manage']
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const ACCOUNTS_API = 'https://mybusinessaccountmanagement.googleapis.com/v1'
const INFO_API = 'https://mybusinessbusinessinformation.googleapis.com/v1'
const V4_API = 'https://mybusiness.googleapis.com/v4' // verify: reviews are still served by the v4 API (not migrated to a v1 "reviews" API)

export async function gbpConfig(): Promise<{ clientId: string; clientSecret: string } | null> {
  const { GOOGLE_BUSINESS_CLIENT_ID: clientId, GOOGLE_BUSINESS_CLIENT_SECRET: clientSecret } = await platformKeys(['GOOGLE_BUSINESS_CLIENT_ID', 'GOOGLE_BUSINESS_CLIENT_SECRET'] as const)
  return clientId && clientSecret ? { clientId, clientSecret } : null
}
export const gbpRedirectUri = () => `${appBaseUrl()}/api/google-reviews/callback`

export async function gbpAuthUrl(state: string): Promise<string | null> {
  const cfg = await gbpConfig()
  if (!cfg) return null
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: gbpRedirectUri(), response_type: 'code',
    scope: GBP_SCOPES.join(' '), access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true', state,
  })
  return `${AUTH_URL}?${q.toString()}`
}

const aad = (userId: string) => `google_review_connections:${userId}:refresh_token`
export const sealRefreshToken = (userId: string, token: string) => encryptSecret(token, aad(userId))
const openRefreshToken = (userId: string, stored: string | null | undefined) => decryptSecret(stored, aad(userId))

/** Authorization code → refresh token + the Google account's email. */
export async function exchangeCode(code: string): Promise<{ refreshToken: string; email: string | null }> {
  const cfg = await gbpConfig()
  if (!cfg) throw new Error('google_not_configured')
  const { data } = await axios.post(TOKEN_URL, new URLSearchParams({
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: gbpRedirectUri(), grant_type: 'authorization_code',
  }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 })
  if (!data?.refresh_token) throw new Error('no_refresh_token')
  let email: string | null = null
  try {
    const payload = JSON.parse(Buffer.from(String(data.id_token || '').split('.')[1] || '', 'base64url').toString('utf8'))
    email = typeof payload?.email === 'string' ? payload.email : null
  } catch { /* email is cosmetic */ }
  return { refreshToken: data.refresh_token, email }
}

export class GoogleAuthError extends Error { constructor(m = 'google_auth') { super(m) } }

const tokenCache = new Map<string, { token: string; exp: number }>()

/** Access token for an account's connection; GoogleAuthError when the grant was revoked. */
export async function accessToken(conn: { user_id: string; refresh_token: string | null }): Promise<string> {
  const cfg = await gbpConfig()
  if (!cfg) throw new Error('google_not_configured')
  const refresh = openRefreshToken(conn.user_id, conn.refresh_token)
  if (!refresh) throw new GoogleAuthError('no_refresh_token')
  const hit = tokenCache.get(conn.user_id)
  if (hit && hit.exp > Date.now() + 60_000) return hit.token
  try {
    const { data } = await axios.post(TOKEN_URL, new URLSearchParams({
      client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: refresh, grant_type: 'refresh_token',
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 })
    const token = String(data?.access_token || '')
    if (!token) throw new GoogleAuthError()
    tokenCache.set(conn.user_id, { token, exp: Date.now() + (Number(data?.expires_in) || 3000) * 1000 })
    if (tokenCache.size > 2000) tokenCache.clear()
    return token
  } catch (e) {
    if ((e as { response?: { data?: { error?: string } } })?.response?.data?.error === 'invalid_grant') throw new GoogleAuthError('invalid_grant')
    throw e
  }
}

export function forgetToken(userId: string) { tokenCache.delete(userId) }

export async function revokeGrant(conn: { user_id: string; refresh_token: string | null }): Promise<void> {
  forgetToken(conn.user_id)
  const refresh = openRefreshToken(conn.user_id, conn.refresh_token)
  if (!refresh) return
  await axios.post(`${REVOKE_URL}?token=${encodeURIComponent(refresh)}`, null, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }).catch(() => {})
}

/** Short error text for logs / the dashboard (never contains tokens). */
export function googleErrText(e: unknown): string {
  const x = e as { response?: { status?: number; data?: { error?: { message?: string; status?: string } | string } }; message?: string }
  const d = x?.response?.data?.error
  return `${x?.response?.status || ''} ${typeof d === 'string' ? d : d?.status || d?.message || x?.message || ''}`.trim().slice(0, 300)
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

export interface GbpLocation { account: string; account_label: string; name: string; title: string; address: string | null; review_url: string | null; maps_url: string | null }

/** Every location the Google user manages (accounts × locations; capped at 10 pages each). */
export async function listLocations(token: string): Promise<GbpLocation[]> {
  const accounts: { name: string; accountName?: string }[] = []
  let pageToken = ''
  for (let i = 0; i < 10; i++) {
    const { data } = await axios.get(`${ACCOUNTS_API}/accounts`, { headers: auth(token), params: { pageSize: 20, ...(pageToken ? { pageToken } : {}) }, timeout: 15000 })
    accounts.push(...((data?.accounts || []) as { name: string; accountName?: string }[]))
    pageToken = data?.nextPageToken || ''
    if (!pageToken) break
  }
  const out: GbpLocation[] = []
  for (const acc of accounts.slice(0, 20)) {
    let lp = ''
    for (let i = 0; i < 10; i++) {
      const { data } = await axios.get(`${INFO_API}/${acc.name}/locations`, {
        headers: auth(token),
        // verify: readMask field names (title, storefrontAddress, metadata.newReviewUri / metadata.mapsUri)
        params: { readMask: 'name,title,storefrontAddress,metadata', pageSize: 100, ...(lp ? { pageToken: lp } : {}) },
        timeout: 15000,
      })
      for (const l of (data?.locations || []) as { name: string; title?: string; storefrontAddress?: { addressLines?: string[]; locality?: string; administrativeArea?: string }; metadata?: { newReviewUri?: string; mapsUri?: string } }[]) {
        if (!/^locations\/[\w-]+$/.test(l.name || '')) continue
        out.push({
          account: acc.name, account_label: acc.accountName || acc.name, name: l.name, title: l.title || l.name,
          address: formatAddress(l.storefrontAddress), review_url: l.metadata?.newReviewUri || null, maps_url: l.metadata?.mapsUri || null,
        })
      }
      lp = data?.nextPageToken || ''
      if (!lp) break
    }
  }
  return out
}

/**
 * Reviews of a location, newest update first, until a page reaches `since`
 * (or `maxPages` × 50), from page `start` on. Also returns the location's average and
 * total, and `next`: the page to go on with when reviews are left (null: all read).
 */
export async function fetchReviews(token: string, path: string, since: string | null, maxPages = 10, until = Infinity, start = ''): Promise<{ pages: ApiReview[][]; average: number | null; total: number | null; next: string | null }> {
  const pages: ApiReview[][] = []
  let pageToken = start
  let next: string | null = null
  let average: number | null = null
  let total: number | null = null
  for (;;) {
    const { data } = await axios.get(`${V4_API}/${path}/reviews`, {
      headers: auth(token),
      params: { pageSize: 50, orderBy: 'updateTime desc', ...(pageToken ? { pageToken } : {}) }, // verify: orderBy value accepted by v4 reviews.list
      timeout: 20000,
    })
    const page = (data?.reviews || []) as ApiReview[]
    pages.push(page)
    if (average === null && typeof data?.averageRating === 'number') average = data.averageRating
    if (total === null && typeof data?.totalReviewCount === 'number') total = data.totalReviewCount
    pageToken = data?.nextPageToken || ''
    if (!pageToken || !needMorePages(page, since, 0, 1)) break // everything, or everything since `since`
    if (Date.now() > until || pages.length >= maxPages) { next = pageToken; break }
  }
  return { pages, average, total, next }
}

export async function putReply(token: string, path: string, reviewId: string, comment: string): Promise<{ comment: string; updateTime: string | null }> {
  const { data } = await axios.put(`${V4_API}/${path}/reviews/${encodeURIComponent(reviewId)}/reply`, { comment }, { headers: auth(token), timeout: 15000 })
  return { comment: String(data?.comment ?? comment), updateTime: data?.updateTime || null }
}

export async function deleteReply(token: string, path: string, reviewId: string): Promise<void> {
  await axios.delete(`${V4_API}/${path}/reviews/${encodeURIComponent(reviewId)}/reply`, { headers: auth(token), timeout: 15000 })
}

/** Whether the review itself is still on Google (a reply to a deleted review answers 404). */
export async function reviewExists(token: string, path: string, reviewId: string): Promise<boolean> {
  try {
    await axios.get(`${V4_API}/${path}/reviews/${encodeURIComponent(reviewId)}`, { headers: auth(token), timeout: 15000 })
    return true
  } catch (e) {
    if ((e as { response?: { status?: number } })?.response?.status === 404) return false
    throw e
  }
}
