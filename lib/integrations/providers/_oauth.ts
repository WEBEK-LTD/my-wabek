// Token refresh shared by the OAuth providers.
import type { ConnectorContext, OAuthSpec } from '../types'
import { ConnectorError } from '../types'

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
  if (stale && spec.refresh && c.refresh_token) {
    if (!ctx.oauthClient) throw new ConnectorError('oauth_not_configured', 'OAuth app is not configured on this server')
    const next = await spec.refresh(ctx.http, {
      clientId: ctx.oauthClient.clientId, clientSecret: ctx.oauthClient.clientSecret,
      credentials: c, settings: ctx.settings as Record<string, string>,
    })
    ctx.credentials = { ...c, ...next }
    await ctx.onCredentials?.(ctx.credentials)
  }
  if (!ctx.credentials.access_token) throw new ConnectorError('auth_failed', 'Not connected (no access token)')
  return ctx.credentials.access_token
}
