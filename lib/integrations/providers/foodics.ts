// Foodics API v5 (restaurant POS): customers + orders. No invoice creation —
// Foodics orders are the receipts. OAuth via console.foodics.com.
// Docs: developers.foodics.com
import type { AccountingConnector, ConnectorContext, NormalizedCustomer, NormalizedOrder, OAuthSpec, OrderStage } from '../types'
import { ensureOk, joinPhone, num, str, withQuery } from '../util'
import { accessToken, expiresAt } from './_oauth'

function hosts(settings: Record<string, string> | Record<string, unknown>) {
  const sandbox = (settings as Record<string, string>).environment === 'sandbox'
  return {
    console: sandbox ? 'https://console-sandbox.foodics.com' : 'https://console.foodics.com',
    api: sandbox ? 'https://api-sandbox.foodics.com' : 'https://api.foodics.com',
  }
}

export const oauth: OAuthSpec = {
  scopes: [],
  authorizeUrl: ({ clientId, state, settings }) => withQuery(`${hosts(settings).console}/authorize`, { client_id: clientId, state }),
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code, settings }) {
    const h = hosts(settings)
    const r = ensureOk(await http<any>({ method: 'POST', url: `${h.api}/oauth/token`, json: { grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri } }), 'Foodics token') // eslint-disable-line @typescript-eslint/no-explicit-any
    const token = str(r.data?.access_token)
    const me = await http<any>({ url: `${h.api}/v5/whoami`, headers: { Authorization: `Bearer ${token}` } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    const biz = me.data?.data?.business
    return {
      credentials: { access_token: token, refresh_token: str(r.data?.refresh_token), ...(r.data?.expires_in ? { expires_at: expiresAt(r.data.expires_in) } : {}) },
      accountId: str(biz?.reference || biz?.id), accountName: str(biz?.name) || 'Foodics',
    }
  },
  async refresh(http, { clientId, clientSecret, credentials, settings }) {
    const r = ensureOk(await http<any>({ method: 'POST', url: `${hosts(settings).api}/oauth/token`, json: { grant_type: 'refresh_token', refresh_token: credentials.refresh_token, client_id: clientId, client_secret: clientSecret } }), 'Foodics token refresh') // eslint-disable-line @typescript-eslint/no-explicit-any
    return { access_token: str(r.data?.access_token), refresh_token: str(r.data?.refresh_token) || credentials.refresh_token, ...(r.data?.expires_in ? { expires_at: expiresAt(r.data.expires_in) } : {}) }
  },
}

async function headers(ctx: ConnectorContext) { return { Authorization: `Bearer ${await accessToken(ctx, oauth)}` } }
const api = (ctx: ConnectorContext) => `${hosts(ctx.settings).api}/v5`

function toCustomer(c: any): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return { externalId: str(c?.id), name: str(c?.name), phone: joinPhone(c?.dial_code, c?.phone), email: str(c?.email) || undefined, createdAt: str(c?.created_at) || undefined, updatedAt: str(c?.updated_at) || undefined }
}

// Order status: 1 Pending, 2 Active, 3 Declined, 4 Closed, 5 Returned, 6 Joined, 7 Void (verify)
const STATUS: Record<string, OrderStage> = { 1: 'pending', 2: 'processing', 3: 'cancelled', 4: 'delivered', 5: 'refunded', 6: 'delivered', 7: 'cancelled' }

export function foodicsOrder(o: any, currency = 'SAR'): NormalizedOrder { // eslint-disable-line @typescript-eslint/no-explicit-any
  const stage = STATUS[str(o?.status)] || 'unknown'
  return {
    externalId: str(o?.id), number: str(o?.reference || o?.number || o?.id), stage, providerStatus: str(o?.status),
    isCod: false, paid: stage === 'delivered', total: { amount: num(o?.total_price), currency },
    customer: toCustomer(o?.customer || {}),
    items: (o?.products || []).map((p: any) => ({ externalId: str(p?.product?.id), sku: str(p?.product?.sku) || undefined, name: str(p?.product?.name), quantity: num(p?.quantity, 1), unitPrice: num(p?.unit_price), total: num(p?.total_price) })), // eslint-disable-line @typescript-eslint/no-explicit-any
    createdAt: str(o?.created_at) || undefined, updatedAt: str(o?.updated_at) || undefined,
  }
}

export const connector: AccountingConnector = {
  async verify(ctx) {
    const r = ensureOk(await ctx.http<any>({ url: `${api(ctx)}/whoami`, headers: await headers(ctx) }), 'Foodics whoami') // eslint-disable-line @typescript-eslint/no-explicit-any
    const b = r.data?.data?.business
    return { accountId: str(b?.reference || b?.id), accountName: str(b?.name) || 'Foodics' }
  },

  async listCustomers(ctx, cursor) {
    const page = Number(cursor) || 1
    const r = ensureOk(await ctx.http<any>({ url: `${api(ctx)}/customers`, headers: await headers(ctx), query: { page } }), 'Foodics customers') // eslint-disable-line @typescript-eslint/no-explicit-any
    const last = Number(r.data?.meta?.last_page) || page
    return { items: (r.data?.data || []).map(toCustomer), next: page < last ? String(page + 1) : null }
  },

  async upsertCustomer(ctx, c) {
    const h = await headers(ctx)
    if (c.phone) {
      const r = await ctx.http<any>({ url: `${api(ctx)}/customers`, headers: h, query: { 'filter[phone]': c.phone.slice(-9) } }) // eslint-disable-line @typescript-eslint/no-explicit-any
      const hit = r.ok ? r.data?.data?.[0] : null
      if (hit?.id) return { externalId: str(hit.id) }
    }
    // Foodics splits the number: dial_code + national number (verify: dial_code is numeric without +)
    const dial = c.phone.length > 9 ? c.phone.slice(0, c.phone.length - 9) : ''
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${api(ctx)}/customers`, headers: h, json: { name: c.name || `+${c.phone}`, dial_code: dial ? Number(dial) : undefined, phone: c.phone.slice(-9), email: c.email || undefined } }), 'Foodics create customer') // eslint-disable-line @typescript-eslint/no-explicit-any
    return { externalId: str(r.data?.data?.id) }
  },

  async listOrders(ctx, cursor, since) {
    const page = Number(cursor) || 1
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      url: `${api(ctx)}/orders`, headers: await headers(ctx),
      query: { page, include: 'customer,products.product', 'filter[updated_after]': since || undefined, sort: '-updated_at' }, // verify: filter name
    }), 'Foodics orders')
    const last = Number(r.data?.meta?.last_page) || page
    const cur = str((ctx.settings as Record<string, string>).currency) || 'SAR'
    return { items: (r.data?.data || []).map((o: unknown) => foodicsOrder(o, cur)), next: page < last ? String(page + 1) : null }
  },
}
