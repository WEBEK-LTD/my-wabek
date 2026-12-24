// Zoho CRM API v6 (multi-DC OAuth). Docs: zoho.com/crm/developer/docs/api/v6
// settings.dc = com | eu | in | com.au | sa | ae …; api_domain from the token answer.
import type { ConnectorContext, CrmConnector, InvoiceLine, NormalizedCustomer, NormalizedDeal, OAuthSpec } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, fullName, missingPermission, nameless, normalizePhone, str, withQuery } from '../util'
import { accessToken, expiresAt } from './_oauth'

const DCS = new Set(['com', 'eu', 'in', 'com.au', 'jp', 'ca', 'sa', 'ae', 'com.cn'])
export function accountsHost(settings: Record<string, unknown>): string {
  const dc = DCS.has(str(settings.dc)) ? str(settings.dc) : 'com'
  return `https://accounts.zoho.${dc}`
}

export const oauth: OAuthSpec = {
  scopes: ['ZohoCRM.modules.ALL', 'ZohoCRM.org.READ', 'ZohoCRM.settings.READ'],
  authorizeUrl: ({ clientId, redirectUri, state, settings }) => withQuery(`${accountsHost(settings)}/oauth/v2/auth`, {
    scope: oauth.scopes.join(','), client_id: clientId, response_type: 'code', access_type: 'offline', prompt: 'consent', redirect_uri: redirectUri, state,
  }),
  async exchangeCode(http, { clientId, clientSecret, redirectUri, code, settings, query }) {
    // Zoho sends the user's accounts server back (accounts-server) — prefer it over the chosen DC.
    const host = /^https:\/\/accounts\.zoho\.[a-z.]+$/.test(str(query['accounts-server'])) ? str(query['accounts-server']) : accountsHost(settings)
    const r = ensureOk(await http<any>({ method: 'POST', url: `${host}/oauth/v2/token`, form: { grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code } }), 'Zoho token') // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.data?.error) throw new ConnectorError('auth_failed', 'Zoho refused the authorization', 400, str(r.data.error))
    const apiDomain = str(r.data?.api_domain) || 'https://www.zohoapis.com'
    const token = str(r.data?.access_token)
    let accountId = '', accountName = 'Zoho CRM'
    const org = await http<any>({ url: `${apiDomain}/crm/v6/org`, headers: { Authorization: `Zoho-oauthtoken ${token}` } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (org.ok) { accountId = str(org.data?.org?.[0]?.id); accountName = str(org.data?.org?.[0]?.company_name) || accountName }
    return {
      credentials: { access_token: token, refresh_token: str(r.data?.refresh_token), expires_at: expiresAt(r.data?.expires_in) },
      accountId, accountName, settings: { api_domain: apiDomain, accounts_server: host },
    }
  },
  async refresh(http, { clientId, clientSecret, credentials, settings }) {
    const host = str(settings.accounts_server) || accountsHost(settings)
    const r = ensureOk(await http<any>({ method: 'POST', url: `${host}/oauth/v2/token`, form: { grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: credentials.refresh_token } }), 'Zoho token refresh') // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!r.data?.access_token) throw new ConnectorError('auth_failed', 'Zoho refresh failed', 401, str(r.data?.error))
    return { access_token: str(r.data.access_token), expires_at: expiresAt(r.data.expires_in) } // Zoho keeps the same refresh token
  },
}

const api = (ctx: ConnectorContext) => `${str((ctx.settings as Record<string, string>).api_domain) || 'https://www.zohoapis.com'}/crm/v6`
async function headers(ctx: ConnectorContext) { return { Authorization: `Zoho-oauthtoken ${await accessToken(ctx, oauth)}` } }

function toCustomer(c: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: str(c.id), name: str(c.Full_Name) || fullName(c.First_Name, c.Last_Name), firstName: str(c.First_Name) || undefined, lastName: str(c.Last_Name) || undefined,
    phone: normalizePhone(c.Mobile || c.Phone, cc), email: str(c.Email) || undefined, updatedAt: str(c.Modified_Time) || undefined,
  }
}

const FIELDS = 'First_Name,Last_Name,Full_Name,Email,Phone,Mobile,Modified_Time'

/** The contact with this id, else with this phone however it is written there, else with this email. */
async function findContact(ctx: ConnectorContext, c: NormalizedCustomer): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const read = async (path: string, query: Record<string, string>) => {
    const r = await ctx.http<any>({ url: `${api(ctx)}/Contacts${path}`, headers: await headers(ctx), query: { ...query, fields: FIELDS } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.status === 204 || r.status === 404 || (r.status === 400 && /INVALID_DATA|INVALID_URL/.test(r.text))) return []
    return (ensureOk(r, 'Zoho contacts').data?.data || []) as any[] // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  if (/^\d{10,}$/.test(c.externalId)) {
    const [known] = await read(`/${c.externalId}`, {})
    if (known) return known
  }
  if (c.phone) {
    const same = (rows: any[]) => rows.find(p => [p.Mobile, p.Phone].some(v => v && str(v).replace(/\D/g, '').endsWith(c.phone.slice(-9)))) // eslint-disable-line @typescript-eslint/no-explicit-any
    const hit = same(await read('/search', { phone: c.phone }))
      || same(await read('/search', { criteria: `((Phone:equals:+${c.phone})or(Mobile:equals:+${c.phone}))` }))
    if (hit) return hit
  }
  return c.email ? (await read('/search', { email: c.email }))[0] : undefined
}

/** A deal only names its contact: phone and email are read from the contact itself. */
async function dealContacts(ctx: ConnectorContext, all: string[]): Promise<Map<string, NormalizedCustomer>> {
  const ids = Array.from(new Set(all.filter(Boolean)))
  const out = new Map<string, NormalizedCustomer>()
  for (let i = 0; i < ids.length; i += 100) {
    const r = await ctx.http<any>({ url: `${api(ctx)}/Contacts`, headers: await headers(ctx), query: { ids: ids.slice(i, i + 100).join(','), fields: FIELDS } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.status === 204 || missingPermission(r)) continue // deleted, or this user may see deals only: the deal comes without a number
    for (const c of ensureOk(r, 'Zoho contacts').data?.data || []) out.set(str(c.id), toCustomer(c, ctx.countryCode))
  }
  return out
}

/** Body of a new contact (Last_Name is mandatory in Zoho). */
export function contactBody(c: NormalizedCustomer) {
  const parts = str(c.name).trim().split(/\s+/)
  const last = c.lastName || (parts.length > 1 ? parts.slice(1).join(' ') : parts[0]) || c.email || `+${c.phone}`
  const first = c.firstName || (parts.length > 1 ? parts[0] : '')
  const rec: Record<string, unknown> = { Last_Name: last }
  if (first) rec.First_Name = first
  if (c.email) rec.Email = c.email
  if (c.phone) { rec.Mobile = `+${c.phone}`; rec.Phone = `+${c.phone}` }
  return { data: [rec] }
}

export const connector: CrmConnector = {
  async verify(ctx) {
    const r = ensureOk(await ctx.http<any>({ url: `${api(ctx)}/org`, headers: await headers(ctx) }), 'Zoho org') // eslint-disable-line @typescript-eslint/no-explicit-any
    const o = r.data?.org?.[0]
    return { accountId: str(o?.id), accountName: str(o?.company_name) || 'Zoho CRM' }
  },

  async listContacts(ctx, cursor, since) {
    // cursor = "p:<page>" or "t:<page_token>" (page tokens past 2,000 records)
    const query: Record<string, string | number> = { fields: FIELDS, per_page: 200 }
    if (cursor?.startsWith('t:')) query.page_token = cursor.slice(2)
    else query.page = Number(cursor?.slice(2)) || 1
    const h: Record<string, string> = await headers(ctx)
    if (since) h['If-Modified-Since'] = since
    const r = await ctx.http<any>({ url: `${api(ctx)}/Contacts`, headers: h, query }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.status === 204 || r.status === 304) return { items: [], next: null }
    ensureOk(r, 'Zoho contacts')
    const info = r.data?.info || {}
    const next = info.more_records ? (info.next_page_token ? `t:${info.next_page_token}` : `p:${(Number(info.page) || 1) + 1}`) : null
    return { items: (r.data?.data || []).map((c: unknown) => toCustomer(c, ctx.countryCode)), next }
  },

  async upsertContact(ctx, c, opts) {
    const save = async (method: 'POST' | 'PUT', path: string, json: unknown) => {
      const r = await ctx.http<any>({ method, url: `${api(ctx)}/Contacts${path}`, headers: await headers(ctx), json }) // eslint-disable-line @typescript-eslint/no-explicit-any
      const row = r.data?.data?.[0]
      if (!row) ensureOk(r, 'Zoho contact')
      return row
    }
    const refuse = (row: any) => new ConnectorError('provider_error', 'Zoho refused the contact', 400, str(row?.message)) // eslint-disable-line @typescript-eslint/no-explicit-any
    let found = await findContact(ctx, c)
    if (!found) {
      const row = await save('POST', '', contactBody(c))
      if (row?.status === 'success') return { externalId: str(row.details?.id) }
      // A field the account keeps unique: the contact is there already.
      const twin = row?.code === 'DUPLICATE_DATA' ? str(row.details?.id || row.details?.duplicate_record?.id) : ''
      if (!twin) throw refuse(row)
      found = await findContact(ctx, { externalId: twin, name: '', phone: '' })
      if (!found) return { externalId: twin }
    }
    // The person's own name in Zoho stays: a WhatsApp nickname must not replace it.
    const fresh = contactBody(c).data[0]
    const rec: Record<string, unknown> = {}
    if (c.name && nameless(str(found.Full_Name) || fullName(found.First_Name, found.Last_Name))) { rec.Last_Name = fresh.Last_Name; if (fresh.First_Name) rec.First_Name = fresh.First_Name }
    if (c.phone && !found.Phone && !found.Mobile) { rec.Mobile = fresh.Mobile; rec.Phone = fresh.Phone }
    if (c.email && (!found.Email || opts?.newEmail) && c.email !== found.Email) rec.Email = c.email
    if (Object.keys(rec).length) {
      const row = await save('PUT', `/${str(found.id)}`, { data: [rec] })
      if (row?.status !== 'success') throw refuse(row)
    }
    return { externalId: str(found.id) }
  },

  async listWonDeals(ctx, since) {
    // Only the deals changed since the last time: a search never gives more than the first 2,000.
    const after = since ? `and(Modified_Time:greater_than:${new Date(since).toISOString().slice(0, 19)}+00:00)` : ''
    const rows: any[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let page = 1; page <= 10; page++) {
      const r = await ctx.http<any>({ url: `${api(ctx)}/Deals/search`, headers: await headers(ctx), query: { criteria: after ? `((Stage:equals:Closed Won)${after})` : '(Stage:equals:Closed Won)', page, per_page: 200 } }) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (r.status === 204) break
      ensureOk(r, 'Zoho deals')
      rows.push(...(r.data?.data || []))
      if (!r.data?.info?.more_records) break
    }
    const people = await dealContacts(ctx, rows.map(d => str(d.Contact_Name?.id)))
    return rows.filter(d => !since || !(Date.parse(str(d.Modified_Time || d.Closing_Date)) <= Date.parse(since))).map(d => ({
      externalId: str(d.id), title: str(d.Deal_Name), won: true, stage: str(d.Stage), closedAt: str(d.Closing_Date) || undefined,
      amount: { amount: Number(d.Amount) || 0, currency: str(d.Currency) },
      contact: d.Contact_Name?.id ? people.get(str(d.Contact_Name.id)) || { externalId: str(d.Contact_Name.id), name: str(d.Contact_Name.name), phone: '' } : undefined,
    }))
  },

  async createSaleOrder(ctx, deal: NormalizedDeal, lines: InvoiceLine[]) {
    const s = ctx.settings as Record<string, string>
    let contactId = deal.contact?.externalId && /^\d+$/.test(deal.contact.externalId) ? deal.contact.externalId : ''
    if (!contactId && deal.contact) contactId = (await connector.upsertContact(ctx, deal.contact)).externalId
    const rec: Record<string, unknown> = {
      Subject: deal.title.slice(0, 120),
      Ordered_Items: lines.map(l => ({ Product_Name: s.product_id ? { id: s.product_id } : undefined, Quantity: l.quantity, List_Price: l.unitPrice, Description: l.description })), // verify: Product_Name is required per line
    }
    if (contactId) rec.Contact_Name = { id: contactId }
    if (/^\d+$/.test(deal.externalId)) rec.Deal_Name = { id: deal.externalId }
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${api(ctx)}/Sales_Orders`, headers: await headers(ctx), json: { data: [rec] } }), 'Zoho sales order') // eslint-disable-line @typescript-eslint/no-explicit-any
    const row = r.data?.data?.[0]
    if (row?.status !== 'success') throw new ConnectorError('provider_error', 'Zoho refused the sales order', 400, str(row?.message))
    return { externalId: str(row.details?.id) }
  },
}
