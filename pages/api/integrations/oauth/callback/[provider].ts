import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyState } from '@/lib/security'
import { logAction } from '@/lib/middleware'
import { getProvider } from '@/lib/integrations/registry'
import { OAUTH_SPECS, STORE_CONNECTORS } from '@/lib/integrations/providers'
import {
  canAddConnection, contextFor, encryptCredentials, errorCode, integrationGate, errorText, logEvent, newWebhookToken, oauthClientFor, type ConnectionRow,
} from '@/lib/integrations/server'
import { appBaseUrl } from '@/lib/integrations/engine'
import { fetchHttp } from '@/lib/integrations/util'

type State = { u: string; m: string | null; p: string; s: Record<string, string>; io: boolean; r: string | null }

// GET /api/integrations/oauth/callback/:provider?code&state — the provider redirects here after consent.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end()
  const def = getProvider(req.query.provider)
  const spec = def ? OAUTH_SPECS[def.id] : undefined
  const state = verifyState<State>(req.query.state)
  const back = (q: string, path?: string | null) => {
    const base = path || '/dashboard/crm/connectors'
    return res.redirect(302, `${base}${base.includes('?') ? '&' : '?'}${q}`)
  }
  if (!def || !spec || !state || state.p !== def.id) return back('oauth_error=invalid_state')
  if (req.query.error) return back(`oauth_error=${encodeURIComponent(String(req.query.error).slice(0, 40))}`, state.r)
  const client = await oauthClientFor(def)
  if (!client) return back('oauth_error=oauth_not_configured', state.r)
  const db = supabaseAdmin()
  try {
    const query = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v ?? '')]))
    const got = await spec.exchangeCode(fetchHttp, {
      clientId: client.clientId, clientSecret: client.clientSecret,
      redirectUri: `${appBaseUrl()}/api/integrations/oauth/callback/${def.id}`,
      code: String(req.query.code || ''), settings: state.s || {}, query,
    })
    const settings = { ...(state.s || {}), ...(got.settings || {}) }
    // Reconnect: reuse this account's existing connection to the same provider account.
    const { data: existing } = got.accountId
      ? await db.from('integration_connections').select('*').eq('user_id', state.u).eq('provider', def.id)
        .eq('external_account_id', got.accountId).neq('status', 'disconnected').maybeSingle()
      : { data: null }
    let id = existing?.id as string | undefined
    if (id && existing) {
      await db.from('integration_connections').update({
        credentials: encryptCredentials(id, got.credentials), settings: { ...(existing.settings || {}), ...settings },
        status: 'connected', last_error: null, last_error_at: null, import_only: existing.import_only && state.io, updated_at: new Date().toISOString(),
      }).eq('id', id)
    } else {
      if (!canAddConnection(await integrationGate(state.u, db))) return back('oauth_error=plan_limit', state.r)
      id = randomUUID()
      const { error } = await db.from('integration_connections').insert({
        id, user_id: state.u, provider: def.id, category: def.category, status: 'connected',
        display_name: got.accountName || def.name, external_account_id: got.accountId || null,
        credentials: encryptCredentials(id, got.credentials), settings, webhook_token: newWebhookToken(),
        import_only: !!state.io, created_by: state.m,
      })
      if (error) {
        if (error.code === '23505') return back('oauth_error=account_already_linked', state.r)
        throw error
      }
    }
    await logEvent(db, { userId: state.u, connectionId: id, direction: 'sync', event: 'connected', detail: got.accountName || def.name })
    await logAction({ userId: state.m || state.u, action: 'integration_connected', resource: 'integration_connections', resourceId: id, details: { provider: def.id, oauth: true } })
    const sc = STORE_CONNECTORS[def.id]
    if (sc?.registerWebhooks && def.webhooks === 'auto') {
      const { data: row } = await db.from('integration_connections').select('*').eq('id', id).single()
      try {
        const r = await sc.registerWebhooks(await contextFor(row as ConnectionRow, db), `${appBaseUrl()}/api/integrations/hooks/${def.id}/${(row as ConnectionRow).webhook_token}`)
        await logEvent(db, { userId: state.u, connectionId: id, direction: 'out', event: 'webhooks.register', detail: r.registered.join(', ') })
      } catch (e) {
        await logEvent(db, { userId: state.u, connectionId: id, direction: 'out', event: 'webhooks.register', status: 'error', detail: errorText(e) })
      }
    }
    if (state.r) return back(`connected=${id}`, state.r)
    return res.redirect(302, `/dashboard/crm/connectors/${id}?connected=1`)
  } catch (e) {
    console.error('[integrations] oauth callback', def.id, errorText(e))
    return back(`oauth_error=${encodeURIComponent(errorCode(e))}`, state.r)
  }
}
