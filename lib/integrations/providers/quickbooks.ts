// QuickBooks Online Accounting API v3 (OAuth 2; realmId from the callback).
// Docs: developer.intuit.com/app/developer/qbo/docs/api/accounting
import type { AccountingConnector, ConnectorContext, InvoicePaymentStatus, InvoiceResult, NormalizedCustomer, OAuthSpec } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, normalizePhone, str, withQuery } from '../util'
import { accessToken, expiresAt } from './_oauth'
import { basicAuth } from './_basic'

const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer'
const MINOR = 75 // verify: current minorversion

export const oauth: OAuthSpec = {
  scopes: ['com.intuit.quickbooks.accounting'],
  authorizeUrl: ({ clientId, redirectUri, state }) => withQuery('https://appcenter.intuit.com/connect/oauth2', {
    client_id: clientId, response_type: 'code', scope: oauth.scopes.join(' '), redirect_uri: redirectUri, state,
  }),
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code, query }) {
    const realm = str(query.realmId)
    if (!realm) throw new ConnectorError('provider_error', 'QuickBooks did not return a company (realmId)')
    const r = ensureOk(await http<any>({ method: 'POST', url: TOKEN_URL, headers: { Authorization: basicAuth(clientId, clientSecret) }, form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri } }), 'QuickBooks token') // eslint-disable-line @typescript-eslint/no-explicit-any
    return {
      credentials: { access_token: str(r.data?.access_token), refresh_token: str(r.data?.refresh_token), expires_at: expiresAt(r.data?.expires_in) },
      accountId: realm, settings: { realm_id: realm },
    }
  },
  async refresh(http, { clientId, clientSecret, credentials }) {
    const r = ensureOk(await http<any>({ method: 'POST', url: TOKEN_URL, headers: { Authorization: basicAuth(clientId, clientSecret) }, form: { grant_type: 'refresh_token', refresh_token: credentials.refresh_token } }), 'QuickBooks token refresh') // eslint-disable-line @typescript-eslint/no-explicit-any
    return { access_token: str(r.data?.access_token), refresh_token: str(r.data?.refresh_token) || credentials.refresh_token, expires_at: expiresAt(r.data?.expires_in) }
  },
}

function base(ctx: ConnectorContext) {
  const s = ctx.settings as Record<string, string>
  const host = s.environment === 'sandbox' ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com'
  return `${host}/v3/company/${encodeURIComponent(str(s.realm_id))}`
}
async function headers(ctx: ConnectorContext) { return { Authorization: `Bearer ${await accessToken(ctx, oauth)}` } }

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

async function query<T = any>(ctx: ConnectorContext, sql: string): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/query`, headers: await headers(ctx), query: { query: sql, minorversion: MINOR } }), 'QuickBooks query') // eslint-disable-line @typescript-eslint/no-explicit-any
  return r.data?.QueryResponse || {}
}

export function qboStatus(inv: any): InvoicePaymentStatus { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!inv) return 'unknown'
  const total = Number(inv.TotalAmt), bal = Number(inv.Balance)
  if (/void/i.test(str(inv.PrivateNote)) && total === 0) return 'void'
  if (!Number.isFinite(total) || !Number.isFinite(bal)) return 'unknown'
  if (bal <= 0 && total > 0) return 'paid'
  if (bal > 0 && bal < total) return 'partial'
  return 'unpaid'
}

function mapInvoice(inv: any): InvoiceResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  return { externalId: str(inv?.Id), number: str(inv?.DocNumber) || undefined, status: qboStatus(inv), total: Number(inv?.TotalAmt) || undefined, raw: inv }
}

function toCustomer(c: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: str(c.Id), name: str(c.DisplayName), firstName: str(c.GivenName) || undefined, lastName: str(c.FamilyName) || undefined,
    phone: normalizePhone(c.Mobile?.FreeFormNumber || c.PrimaryPhone?.FreeFormNumber, cc), email: str(c.PrimaryEmailAddr?.Address) || undefined,
    updatedAt: str(c.MetaData?.LastUpdatedTime) || undefined,
  }
}

export const connector: AccountingConnector = {
  async verify(ctx) {
    const realm = str((ctx.settings as Record<string, string>).realm_id)
    const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/companyinfo/${encodeURIComponent(realm)}`, headers: await headers(ctx), query: { minorversion: MINOR } }), 'QuickBooks company') // eslint-disable-line @typescript-eslint/no-explicit-any
    return { accountId: realm, accountName: str(r.data?.CompanyInfo?.CompanyName) || 'QuickBooks' }
  },

  async listCustomers(ctx, cursor) {
    const start = Number(cursor) || 1
    const res = await query<{ Customer?: unknown[] }>(ctx, `select * from Customer STARTPOSITION ${start} MAXRESULTS 100`)
    const list = res.Customer || []
    return { items: list.map(c => toCustomer(c, ctx.countryCode)), next: list.length >= 100 ? String(start + 100) : null }
  },

  async upsertCustomer(ctx, c) {
    if (c.email) {
      const res = await query<{ Customer?: any[] }>(ctx, `select Id from Customer where PrimaryEmailAddr = '${q(c.email)}'`) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (res.Customer?.[0]?.Id) return { externalId: str(res.Customer[0].Id) }
    }
    const name = c.name || c.email || `+${c.phone}`
    const res = await query<{ Customer?: any[] }>(ctx, `select Id from Customer where DisplayName = '${q(name)}'`) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (res.Customer?.[0]?.Id) return { externalId: str(res.Customer[0].Id) }
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${base(ctx)}/customer`, headers: await headers(ctx), query: { minorversion: MINOR },
      json: {
        DisplayName: name.slice(0, 100), GivenName: c.firstName, FamilyName: c.lastName,
        PrimaryEmailAddr: c.email ? { Address: c.email } : undefined, Mobile: c.phone ? { FreeFormNumber: `+${c.phone}` } : undefined,
      },
    }), 'QuickBooks create customer')
    return { externalId: str(r.data?.Customer?.Id) }
  },

  async createInvoice(ctx, inv) {
    const s = ctx.settings as Record<string, string>
    const cust = await connector.upsertCustomer(ctx, inv.customer)
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${base(ctx)}/invoice`, headers: await headers(ctx), query: { minorversion: MINOR },
      json: {
        CustomerRef: { value: cust.externalId }, TxnDate: inv.issueDate, DueDate: inv.dueDate || inv.issueDate,
        CurrencyRef: { value: inv.currency }, PrivateNote: [inv.reference, inv.notes].filter(Boolean).join(' — ').slice(0, 4000),
        Line: inv.lines.map(l => ({
          DetailType: 'SalesItemLineDetail', Amount: Math.round(l.quantity * l.unitPrice * 100) / 100, Description: l.description,
          SalesItemLineDetail: { ItemRef: { value: str(s.item_id) || '1' }, Qty: l.quantity, UnitPrice: l.unitPrice }, // verify: default item id per company
        })),
      },
    }), 'QuickBooks create invoice')
    return mapInvoice(r.data?.Invoice)
  },

  async getInvoice(ctx, id) {
    const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/invoice/${encodeURIComponent(id)}`, headers: await headers(ctx), query: { minorversion: MINOR } }), 'QuickBooks invoice') // eslint-disable-line @typescript-eslint/no-explicit-any
    return mapInvoice(r.data?.Invoice)
  },
}
