// Xero Accounting API (OAuth 2, tenant header). Docs: developer.xero.com
import type { AccountingConnector, ConnectorContext, InvoicePaymentStatus, InvoiceResult, NormalizedCustomer, OAuthSpec } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, normalizePhone, str, withQuery } from '../util'
import { accessToken, expiresAt } from './_oauth'
import { basicAuth } from './_basic'

const API = 'https://api.xero.com/api.xro/2.0'
const TOKEN_URL = 'https://identity.xero.com/connect/token'

export const oauth: OAuthSpec = {
  // verify: apps created after 2026 may need the granular accounting.* scopes.
  scopes: ['openid', 'profile', 'email', 'offline_access', 'accounting.transactions', 'accounting.contacts', 'accounting.settings.read'],
  authorizeUrl: ({ clientId, redirectUri, state }) => withQuery('https://login.xero.com/identity/connect/authorize', {
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: oauth.scopes.join(' '), state,
  }),
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code }) {
    const r = ensureOk(await http<any>({ method: 'POST', url: TOKEN_URL, headers: { Authorization: basicAuth(clientId, clientSecret) }, form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri } }), 'Xero token') // eslint-disable-line @typescript-eslint/no-explicit-any
    const token = str(r.data?.access_token)
    const c = ensureOk(await http<any[]>({ url: 'https://api.xero.com/connections', headers: { Authorization: `Bearer ${token}` } }), 'Xero connections')
    const org = (c.data || []).find(x => x.tenantType === 'ORGANISATION') || c.data?.[0]
    if (!org?.tenantId) throw new ConnectorError('provider_error', 'No Xero organisation was authorised')
    return {
      credentials: { access_token: token, refresh_token: str(r.data?.refresh_token), expires_at: expiresAt(r.data?.expires_in) },
      accountId: str(org.tenantId), accountName: str(org.tenantName), settings: { tenant_id: str(org.tenantId) },
    }
  },
  async refresh(http, { clientId, clientSecret, credentials }) {
    const r = ensureOk(await http<any>({ method: 'POST', url: TOKEN_URL, headers: { Authorization: basicAuth(clientId, clientSecret) }, form: { grant_type: 'refresh_token', refresh_token: credentials.refresh_token } }), 'Xero token refresh') // eslint-disable-line @typescript-eslint/no-explicit-any
    return { access_token: str(r.data?.access_token), refresh_token: str(r.data?.refresh_token) || credentials.refresh_token, expires_at: expiresAt(r.data?.expires_in) }
  },
}

async function headers(ctx: ConnectorContext) {
  return { Authorization: `Bearer ${await accessToken(ctx, oauth)}`, 'xero-tenant-id': str((ctx.settings as Record<string, string>).tenant_id) }
}

export function xeroStatus(inv: any): InvoicePaymentStatus { // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = str(inv?.Status).toUpperCase()
  if (s === 'DRAFT' || s === 'SUBMITTED') return 'draft'
  if (s === 'PAID') return 'paid'
  if (s === 'VOIDED' || s === 'DELETED') return 'void'
  if (s === 'AUTHORISED') return Number(inv?.AmountPaid) > 0 ? 'partial' : 'unpaid'
  return 'unknown'
}

function mapInvoice(inv: any): InvoiceResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  return { externalId: str(inv?.InvoiceID), number: str(inv?.InvoiceNumber) || undefined, status: xeroStatus(inv), total: Number(inv?.Total) || undefined, url: inv?.InvoiceID ? `https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${inv.InvoiceID}` : undefined, raw: inv }
}

function toCustomer(c: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  const phones: any[] = c.Phones || [] // eslint-disable-line @typescript-eslint/no-explicit-any
  const p = phones.find(x => x.PhoneType === 'MOBILE' && x.PhoneNumber) || phones.find(x => x.PhoneNumber)
  return {
    externalId: str(c.ContactID), name: str(c.Name), firstName: str(c.FirstName) || undefined, lastName: str(c.LastName) || undefined,
    phone: p ? normalizePhone(`${p.PhoneCountryCode ? '+' : ''}${str(p.PhoneCountryCode)}${str(p.PhoneAreaCode)}${str(p.PhoneNumber)}`, cc) : '',
    email: str(c.EmailAddress) || undefined, updatedAt: str(c.UpdatedDateUTC) || undefined,
  }
}

export const connector: AccountingConnector = {
  async verify(ctx) {
    const r = ensureOk(await ctx.http<any>({ url: `${API}/Organisation`, headers: await headers(ctx) }), 'Xero organisation') // eslint-disable-line @typescript-eslint/no-explicit-any
    const org = r.data?.Organisations?.[0]
    return { accountId: str((ctx.settings as Record<string, string>).tenant_id), accountName: str(org?.Name) || 'Xero' }
  },

  async listCustomers(ctx, cursor) {
    const page = Number(cursor) || 1
    const r = ensureOk(await ctx.http<any>({ url: `${API}/Contacts`, headers: await headers(ctx), query: { page, where: 'IsCustomer==true' } }), 'Xero contacts') // eslint-disable-line @typescript-eslint/no-explicit-any
    const list: any[] = r.data?.Contacts || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    return { items: list.map(c => toCustomer(c, ctx.countryCode)), next: list.length >= 100 ? String(page + 1) : null }
  },

  async upsertCustomer(ctx, c, known) {
    const h = await headers(ctx)
    if (known) {
      const r = await ctx.http<any>({ url: `${API}/Contacts/${encodeURIComponent(known)}`, headers: h }) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (r.status !== 404 && ensureOk(r, 'Xero contact').data?.Contacts?.[0]?.ContactStatus !== 'ARCHIVED') return { externalId: known }
    }
    for (const term of [c.email, c.phone ? c.phone.slice(-9) : ''].filter(Boolean) as string[]) {
      const r = await ctx.http<any>({ url: `${API}/Contacts`, headers: h, query: { searchTerm: term } }) // eslint-disable-line @typescript-eslint/no-explicit-any
      const hit = r.ok ? r.data?.Contacts?.[0] : null
      if (hit?.ContactID) return { externalId: str(hit.ContactID) }
    }
    const name = c.name || c.email || `+${c.phone}`
    const body = (n: string) => ({ Contacts: [{ Name: n, FirstName: c.firstName, LastName: c.lastName, EmailAddress: c.email, Phones: c.phone ? [{ PhoneType: 'MOBILE', PhoneNumber: `+${c.phone}` }] : [] }] })
    let r = await ctx.http<any>({ method: 'POST', url: `${API}/Contacts`, headers: h, json: body(name) }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.status === 400 && c.phone) r = await ctx.http<any>({ method: 'POST', url: `${API}/Contacts`, headers: h, json: body(`${name} (+${c.phone})`) }) // names are unique in Xero
    ensureOk(r, 'Xero create contact')
    return { externalId: str(r.data?.Contacts?.[0]?.ContactID) }
  },

  async createInvoice(ctx, inv) {
    const s = ctx.settings as Record<string, string>
    const contact = await connector.upsertCustomer(ctx, inv.customer, inv.customerId)
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${API}/Invoices`, headers: await headers(ctx), query: { unitdp: 4 }, // prices of one piece with 4 decimals
      json: { Invoices: [{
        Type: 'ACCREC', Contact: { ContactID: contact.externalId }, Date: inv.issueDate, DueDate: inv.dueDate || inv.issueDate,
        Reference: inv.reference, CurrencyCode: inv.currency, Status: s.invoice_status === 'DRAFT' ? 'DRAFT' : 'AUTHORISED',
        ...(inv.taxIncluded ? { LineAmountTypes: 'Inclusive' } : {}),
        LineItems: inv.lines.map(l => ({ Description: l.sku ? `${l.description} (${l.sku})` : l.description, Quantity: l.quantity, UnitAmount: l.unitPrice, AccountCode: str(s.account_code) || '200' })),
      }] },
    }), 'Xero create invoice')
    return { ...mapInvoice(r.data?.Invoices?.[0]), customerId: contact.externalId }
  },

  async getInvoice(ctx, id) {
    const r = ensureOk(await ctx.http<any>({ url: `${API}/Invoices/${encodeURIComponent(id)}`, headers: await headers(ctx) }), 'Xero invoice') // eslint-disable-line @typescript-eslint/no-explicit-any
    return mapInvoice(r.data?.Invoices?.[0])
  },
}
