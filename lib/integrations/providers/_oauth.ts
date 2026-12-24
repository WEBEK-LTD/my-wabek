// Token refresh shared by the OAuth providers.
import type { ConnectorContext, HttpClient, HttpRequest, OAuthSpec } from '../types'
import { ConnectorError } from '../types'
import { missingPermission } from '../util'

/** Seconds-from-now → ISO timestamp (stored as credentials.expires_at). */
export function expiresAt(seconds: unknown): string {
  const n = Number(seconds)
  return new Date(Date.now() + (Number.isFinite(n) && n > 0 ? n : 3600) * 1000).toISOString()
}

/**
 * A usable access token: refreshes it first when it expires within 2 minutes
 * (and the provider supports refresh), persisting through ctx.onCredentials.
 */
export async function accessToken(ctx: ConnectorContext, spec: OAuthSpec): Promise<string> {
  const c = ctx.credentials
  const exp = c.expires_at ? Date.parse(c.expires_at) : NaN
  const stale = Number.isFinite(exp) && exp - Date.now() < 120_000
  if (stale && spec.refresh && c.refresh_token) await refreshToken(ctx, spec)
  if (!ctx.credentials.access_token) throw new ConnectorError('auth_failed', 'Not connected (no access token)')
  return ctx.credentials.access_token
}

async function refreshToken(ctx: ConnectorContext, spec: OAuthSpec): Promise<void> {
  if (!ctx.oauthClient) throw new ConnectorError('oauth_not_configured', 'OAuth app is not configured on this server')
  const c = ctx.credentials
  try {
    const next = await spec.refresh!(ctx.http, {
      clientId: ctx.oauthClient.clientId, clientSecret: ctx.oauthClient.clientSecret,
      credentials: c, settings: ctx.settings as Record<string, string>,
    })
    ctx.credentials = { ...c, ...next }
    await ctx.onCredentials?.(ctx.credentials)
  } catch (e) {
    // Most providers accept a refresh token once: another run may have used it a moment ago.
    const stored = await ctx.storedCredentials?.()
    if (stored?.access_token && stored.access_token !== c.access_token) { ctx.credentials = stored; return }
    const refused = e instanceof ConnectorError && [400, 401, 403].includes(e.status || 0)
    throw refused ? new ConnectorError('auth_failed', e.message, e.status, e.detail) : e
  }
}

/** A token can be refused before its time: get a new one and send the request once more. */
export function retryWithNewToken(http: HttpClient, ctx: () => ConnectorContext, spec: OAuthSpec): HttpClient {
  return (async (req: HttpRequest) => {
    const r = await http(req)
    const used = ctx().credentials.access_token
    const sent = !!used && Object.values(req.headers || {}).some(v => v.includes(used))
    if (r.status !== 401 || !sent || missingPermission(r) || !spec.refresh || !ctx().credentials.refresh_token) return r
    await refreshToken(ctx(), spec)
    const token = ctx().credentials.access_token
    return http({ ...req, headers: Object.fromEntries(Object.entries(req.headers || {}).map(([k, v]) => [k, v.replace(used, token)])) })
  }) as HttpClient
}
