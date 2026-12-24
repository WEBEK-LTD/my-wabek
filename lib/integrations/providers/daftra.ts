// Daftra API v2 (https://<subdomain>.daftra.com/api2/…), APIKEY header.
// e-invoicing: ZATCA (KSA) and the Egyptian Tax Authority (ETA) are enabled in
// Daftra's own settings — invoices created here are then signed/reported by
// Daftra. We only create the invoice and read its state back.
// verify: filter syntax and payment_status codes against docs.daftra.com.
import type { AccountingConnector, ConnectorContext, InvoicePaymentStatus, InvoiceResult, NormalizedCustomer } from '../types'
import { ConnectorError } from '../types'
import { callingCode, ensureOk, fullName, normalizePhone, str } from '../util'

function base(ctx: ConnectorContext) {
  const sub = str((ctx.settings as Record<string, string>).subdomain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.daftra\.com.*$/, '')
  if (!/^[a-z0-9-]+$/.test(sub)) throw new ConnectorError('invalid_settings', 'Invalid Daftra subdomain')
  return `https://${sub}.daftra.com/api2`
}
const headers = (ctx: ConnectorContext) => ({ APIKEY: str(ctx.credentials.api_key) })

// Invoice.payment_status. verify.
export const DAFTRA_PAYMENT: Record<string, InvoicePaymentStatus> = { '-1': 'draft', '0': 'unpaid', '1': 'partial', '2': 'paid', '3': 'void' }

export function mapDaftraInvoice(inv: any, sub: string): InvoiceResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  const draft = str(inv?.draft) === '1' || inv?.draft === true
  const status = draft ? 'draft' : DAFTRA_PAYMENT[str(inv?.payment_status)] || 'unknown'
  return {
    externalId: str(inv?.id), number: str(inv?.no) || undefined, status,
    url: inv?.id ? `https://${sub}.daftra.com/owner/invoices/view/${inv.id}` : undefined,
    eInvoiceStatus: str(inv?.zatca_status || inv?.eta_status || inv?.einvoice_status) || undefined, // verify: field name
    total: Number(inv?.summary_total) || undefined, // verify: field name
    raw: inv,
  }
}

function toCustomer(c: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: str(c.id), name: str(c.business_name) || fullName(c.first_name, c.last_name), firstName: str(c.first_name) || undefined, lastName: str(c.last_name) || undefined,
    phone: normalizePhone(c.phone2 || c.phone1, callingCode(c.country_code) || cc), email: str(c.email) || undefined, createdAt: str(c.created) || undefined,
  }
}

const sub = (ctx: ConnectorContext) => base(ctx).replace(/^https:\/\/|\.daftra\.com\/api2$/g, '')

const isClient = (x: any, c: NormalizedCustomer) => // eslint-disable-line @typescript-eslint/no-explicit-any
  (!!c.phone && [x?.phone1, x?.phone2].some(p => p && str(p).replace(/\D/g, '').endsWith(c.phone.slice(-9)))) || (!!c.email && str(x?.email).toLowerCase() === c.email.toLowerCase())

export const connector: AccountingConnector = {
  async verify(ctx) {
    ensureOk(await ctx.http({ url: `${base(ctx)}/clients.json`, headers: headers(ctx), query: { limit: 1 } }), 'Daftra login')
    return { accountId: sub(ctx), accountName: `${sub(ctx)}.daftra.com` }
  },

  async listCustomers(ctx, cursor) {
    const page = Number(cursor) || 1
    const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/clients.json`, headers: headers(ctx), query: { page, limit: 100 } }), 'Daftra clients') // eslint-disable-line @typescript-eslint/no-explicit-any
    const items = (r.data?.data || []).map((x: any) => toCustomer(x.Client || x, ctx.countryCode)) // eslint-disable-line @typescript-eslint/no-explicit-any
    const pages = Number(r.data?.pagination?.page_count) || 1
    return { items, next: page < pages ? String(page + 1) : null }
  },

  async upsertCustomer(ctx, c, known) {
    if (known) {
      const r = await ctx.http<any>({ url: `${base(ctx)}/clients/${encodeURIComponent(known)}.json`, headers: headers(ctx) }) // eslint-disable-line @typescript-eslint/no-explicit-any
      if (r.status !== 404 && ensureOk(r, 'Daftra client').data?.data) return { externalId: known }
    }
    const filters: Record<string, string>[] = []
    // A number is found only the way it is written there: with "+" as WABEK writes it, or as somebody typed it.
    if (c.phone) for (const form of [`+${c.phone}`, c.phone]) filters.push({ 'filter[phone1]': form }) // verify: filter param
    if (c.email) filters.push({ 'filter[email]': c.email })
    for (const q of filters) {
      const r = await ctx.http<any>({ url: `${base(ctx)}/clients.json`, headers: headers(ctx), query: { ...q, limit: 20 } }) // eslint-disable-line @typescript-eslint/no-explicit-any
      // A filter the account does not know is left out by Daftra: the answer is then any client.
      const hit = r.ok ? (r.data?.data || []).map((x: any) => x.Client || x).find((x: any) => isClient(x, c)) : null // eslint-disable-line @typescript-eslint/no-explicit-any
      if (hit?.id) return { externalId: str(hit.id) }
    }
    const [first, ...rest] = str(c.name).split(/\s+/)
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${base(ctx)}/clients.json`, headers: headers(ctx),
      json: { Client: { type: 2, is_offline: 1, first_name: c.firstName || first || '', last_name: c.lastName || rest.join(' '), business_name: c.name, email: c.email || '', phone1: c.phone ? `+${c.phone}` : '', country_code: c.address?.country || '' } },
    }), 'Daftra create client')
    const id = str(r.data?.id)
    if (!id) throw new ConnectorError('provider_error', 'Daftra did not return a client id', r.status, r.text.slice(0, 300))
    return { externalId: id }
  },

  async createInvoice(ctx, inv) {
    const client = await connector.upsertCustomer(ctx, inv.customer, inv.customerId)
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${base(ctx)}/invoices.json`, headers: headers(ctx),
      json: {
        Invoice: { client_id: Number(client.externalId) || client.externalId, date: inv.issueDate, due_date: inv.dueDate || inv.issueDate, currency_code: inv.currency, notes: inv.notes || '', po_number: inv.reference, draft: 0 },
        InvoiceItem: inv.lines.map(l => ({ item: l.description.slice(0, 200), description: l.sku || '', unit_price: l.unitPrice, quantity: l.quantity })),
      },
    }), 'Daftra create invoice')
    const id = str(r.data?.id)
    if (!id) throw new ConnectorError('provider_error', 'Daftra did not return an invoice id', r.status, r.text.slice(0, 300))
    const customerId = client.externalId
    try { return { ...await connector.getInvoice!(ctx, id), customerId } } catch { return { externalId: id, status: 'unpaid', customerId } }
  },

  async getInvoice(ctx, id) {
    const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/invoices/${encodeURIComponent(id)}.json`, headers: headers(ctx) }), 'Daftra invoice') // eslint-disable-line @typescript-eslint/no-explicit-any
    return mapDaftraInvoice(r.data?.data?.Invoice || r.data?.Invoice || r.data?.data, sub(ctx))
  },
}
