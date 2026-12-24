// Qoyod API 2.0 (https://api.qoyod.com/2.0), API-KEY header. Saudi accounting
// with ZATCA e-invoicing built in: an invoice created with status "Approved"
// is issued (and reported/cleared with ZATCA by Qoyod when the account has
// e-invoicing enabled); "Draft" is not.
// Invoice lines need a product and an inventory (warehouse) — taken from
// settings.product_id / settings.inventory_id, else the first of each.
// verify: field names (contact vs customer body, line_items) against api.qoyod.com docs.
import type { AccountingConnector, ConnectorContext, InvoicePaymentStatus, InvoiceResult, NormalizedCustomer } from '../types'
import { ConnectorError } from '../types'
import { withoutTax } from '../invoice'
import { ensureOk, normalizePhone, str } from '../util'
import { keyId } from './_basic'

const BASE = 'https://api.qoyod.com/2.0'
const headers = (ctx: ConnectorContext) => ({ 'API-KEY': str(ctx.credentials.api_key) })

export function qoyodStatus(s: unknown): InvoicePaymentStatus {
  const v = str(s).toLowerCase()
  if (v === 'draft') return 'draft'
  if (v === 'paid') return 'paid'
  if (v.includes('partial')) return 'partial'
  if (v === 'void' || v === 'cancelled' || v === 'canceled') return 'void'
  if (v === 'approved' || v === 'overdue' || v === 'unpaid') return 'unpaid'
  return 'unknown'
}

export function mapQoyodInvoice(inv: any): InvoiceResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: str(inv?.id), number: str(inv?.reference) || undefined, status: qoyodStatus(inv?.status),
    eInvoiceStatus: str(inv?.zatca_status || inv?.einvoice_status || (inv?.qrcode_string ? 'issued' : '')) || undefined, // verify
    total: Number(inv?.total_amount ?? inv?.total) || undefined, // verify: field name
    raw: inv,
  }
}

function toCustomer(c: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return { externalId: str(c.id), name: str(c.name || c.organization), phone: normalizePhone(c.phone_number, cc), email: str(c.email) || undefined }
}

async function firstId(ctx: ConnectorContext, path: string, key: string): Promise<string> {
  const r = ensureOk(await ctx.http<any>({ url: `${BASE}/${path}`, headers: headers(ctx), query: { per_page: 1 } }), `Qoyod ${path}`) // eslint-disable-line @typescript-eslint/no-explicit-any
  const id = str(r.data?.[key]?.[0]?.id)
  if (!id) throw new ConnectorError('invalid_settings', `Qoyod has no ${path} — create one first`)
  return id
}

export const connector: AccountingConnector = {
  async verify(ctx) {
    ensureOk(await ctx.http({ url: `${BASE}/customers`, headers: headers(ctx), query: { per_page: 1 } }), 'Qoyod login')
    return { accountId: keyId('qoyod', ctx.credentials.api_key), accountName: 'Qoyod' }
  },

  async listCustomers(ctx, cursor) {
    const page = Number(cursor) || 1
    const r = ensureOk(await ctx.http<any>({ url: `${BASE}/customers`, headers: headers(ctx), query: { page, per_page: 100 } }), 'Qoyod customers') // eslint-disable-line @typescript-eslint/no-explicit-any
    const list: any[] = r.data?.customers || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    return { items: list.map(c => toCustomer(c, ctx.countryCode)), next: list.length >= 100 ? String(page + 1) : null }
  },

  async upsertCustomer(ctx, c, known) {
    if (known) {
      const r = await ctx.http({ url: `${BASE}/customers/${encodeURIComponent(known)}`, headers: headers(ctx) })
      if (r.status !== 404 && ensureOk(r, 'Qoyod customer').ok) return { externalId: known }
    }
    const searches: Record<string, string>[] = []
    if (c.phone) searches.push({ 'q[phone_number_cont]': c.phone.slice(-9) }) // verify: ransack filters
    if (c.email) searches.push({ 'q[email_eq]': c.email })
    for (const q of searches) {
      const r = await ctx.http<any>({ url: `${BASE}/customers`, headers: headers(ctx), query: q }) // eslint-disable-line @typescript-eslint/no-explicit-any
      const hit = r.ok ? (r.data?.customers || []).find((x: any) => !c.phone || normalizePhone(x.phone_number).endsWith(c.phone.slice(-9)) || x.email === c.email) : null // eslint-disable-line @typescript-eslint/no-explicit-any
      if (hit?.id) return { externalId: str(hit.id) }
    }
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${BASE}/customers`, headers: headers(ctx),
      json: { contact: { name: c.name || c.phone, organization: c.name || '', email: c.email || '', phone_number: c.phone ? `+${c.phone}` : '', status: 'Active' } },
    }), 'Qoyod create customer')
    const id = str(r.data?.contact?.id || r.data?.customer?.id)
    if (!id) throw new ConnectorError('provider_error', 'Qoyod did not return a customer id', r.status, r.text.slice(0, 300))
    return { externalId: id }
  },

  async createInvoice(ctx, inv) {
    const s = ctx.settings as Record<string, string>
    const contact = await connector.upsertCustomer(ctx, inv.customer, inv.customerId)
    const productId = str(s.product_id) || await firstId(ctx, 'products', 'products')
    const inventoryId = str(s.inventory_id) || await firstId(ctx, 'inventories', 'inventories')
    // Qoyod adds the tax to the prices it gets.
    const rate = inv.taxRate ?? (Number(s.tax_percent ?? 15) || 0)
    const r = ensureOk(await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
      method: 'POST', url: `${BASE}/invoices`, headers: headers(ctx),
      json: {
        invoice: {
          contact_id: contact.externalId, reference: inv.reference, description: inv.notes || '', issue_date: inv.issueDate, due_date: inv.dueDate || inv.issueDate,
          status: inv.eInvoice || (s.approve_invoices as unknown) === true || s.approve_invoices === 'true' ? 'Approved' : 'Draft', inventory_id: inventoryId,
          line_items: inv.lines.map(l => ({ product_id: productId, description: l.description, quantity: l.quantity, unit_price: inv.taxIncluded ? withoutTax(l.unitPrice, rate) : l.unitPrice, discount: 0, discount_type: 'amount', tax_percent: rate })),
        },
      },
    }), 'Qoyod create invoice')
    const created = r.data?.invoice
    if (!created?.id) throw new ConnectorError('provider_error', 'Qoyod did not return an invoice', r.status, r.text.slice(0, 300))
    return { ...mapQoyodInvoice(created), customerId: contact.externalId }
  },

  async getInvoice(ctx, id) {
    const r = ensureOk(await ctx.http<any>({ url: `${BASE}/invoices/${encodeURIComponent(id)}`, headers: headers(ctx) }), 'Qoyod invoice') // eslint-disable-line @typescript-eslint/no-explicit-any
    return mapQoyodInvoice(r.data?.invoice)
  },
}
