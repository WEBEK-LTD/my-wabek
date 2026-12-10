// Odoo external API over JSON-RPC ({url}/jsonrpc): common.login + object.execute_kw.
// The API key (Preferences → Account Security → New API key) is used as the password.
// verify: Odoo 19 adds the JSON-2 API (/json/2); /jsonrpc remains available but is deprecated there.
import type { ConnectorContext, CrmConnector, InvoiceLine, NormalizedCustomer, NormalizedDeal } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, normalizePhone, str } from '../util'

type Args = unknown[]

function cfg(ctx: ConnectorContext) {
  const s = ctx.settings as Record<string, string>
  const url = str(s.url).trim().replace(/\/+$/, '')
  if (!/^https:\/\//i.test(url)) throw new ConnectorError('invalid_settings', 'The Odoo URL must start with https://')
  return { url, db: str(s.database), user: str(s.username), key: str(ctx.credentials.api_key) }
}

let rpcId = 0
export async function rpc(ctx: ConnectorContext, service: string, method: string, args: Args): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { url } = cfg(ctx)
  const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${url}/jsonrpc`, json: { jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: ++rpcId } }), 'Odoo RPC') // eslint-disable-line @typescript-eslint/no-explicit-any
  if (r.data?.error) {
    const msg = str(r.data.error.data?.message || r.data.error.message)
    throw new ConnectorError(/access|denied|authenticat|password|login/i.test(msg) ? 'auth_failed' : 'provider_error', `Odoo ${method} failed`, 400, msg.slice(0, 300))
  }
  return r.data?.result
}

async function uid(ctx: ConnectorContext): Promise<number> {
  if (ctx.credentials.uid && Number(ctx.credentials.uid) > 0) return Number(ctx.credentials.uid)
  const { db, user, key } = cfg(ctx)
  const id = await rpc(ctx, 'common', 'login', [db, user, key])
  if (!id) throw new ConnectorError('auth_failed', 'Odoo rejected the login (database, user or API key)')
  ctx.credentials = { ...ctx.credentials, uid: String(id) }
  return id
}

export async function execute(ctx: ConnectorContext, model: string, method: string, args: Args, kwargs: Record<string, unknown> = {}) {
  const { db, key } = cfg(ctx)
  return rpc(ctx, 'object', 'execute_kw', [db, await uid(ctx), key, model, method, args, kwargs])
}

const FIELDS = ['name', 'phone', 'mobile', 'email', 'create_date', 'write_date']
function toCustomer(p: any): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: String(p.id), name: str(p.name), phone: normalizePhone(p.mobile || p.phone), email: p.email ? str(p.email) : undefined,
    createdAt: p.create_date ? str(p.create_date) : undefined, updatedAt: p.write_date ? str(p.write_date) : undefined,
  }
}

async function partnerFor(ctx: ConnectorContext, c: NormalizedCustomer): Promise<number> {
  return Number((await connector.upsertContact(ctx, c)).externalId)
}

export const connector: CrmConnector = {
  async verify(ctx) {
    const id = await uid(ctx)
    const { url, db } = cfg(ctx)
    return { accountId: `${db}:${id}`, accountName: url.replace(/^https:\/\//, '') }
  },

  async listContacts(ctx, cursor, since) {
    const offset = Number(cursor) || 0
    const domain: unknown[] = [['type', '=', 'contact']]
    if (since) domain.push(['write_date', '>', since.replace('T', ' ').slice(0, 19)])
    const rows: any[] = await execute(ctx, 'res.partner', 'search_read', [domain], { fields: FIELDS, limit: 200, offset, order: 'id asc' }) || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    return { items: rows.map(toCustomer), next: rows.length >= 200 ? String(offset + 200) : null }
  },

  async upsertContact(ctx, c) {
    const tries: unknown[][] = []
    if (c.phone) { const tail = c.phone.slice(-9); tries.push(['|', ['mobile', 'ilike', tail], ['phone', 'ilike', tail]]) }
    if (c.email) tries.push([['email', '=ilike', c.email]])
    const vals: Record<string, unknown> = { name: c.name || c.email || `+${c.phone}` }
    if (c.phone) vals.mobile = `+${c.phone}`
    if (c.email) vals.email = c.email
    for (const domain of tries) {
      const ids: number[] = await execute(ctx, 'res.partner', 'search', [domain], { limit: 1 }) || []
      if (ids[0]) {
        await execute(ctx, 'res.partner', 'write', [[ids[0]], vals])
        return { externalId: String(ids[0]) }
      }
    }
    const id = await execute(ctx, 'res.partner', 'create', [vals])
    return { externalId: String(id) }
  },

  async createSaleOrder(ctx, deal: NormalizedDeal, lines: InvoiceLine[]) {
    const s = ctx.settings as Record<string, string>
    if (!deal.contact) throw new ConnectorError('invalid_input', 'The deal has no contact')
    const partner = await partnerFor(ctx, deal.contact)
    const productId = Number(s.product_id) || undefined // verify: Odoo 16+ requires product_id on sale.order.line
    if (s.deal_target === 'invoice') {
      const id = await execute(ctx, 'account.move', 'create', [{
        move_type: 'out_invoice', partner_id: partner, ref: deal.title,
        invoice_line_ids: lines.map(l => [0, 0, { name: l.description, quantity: l.quantity, price_unit: l.unitPrice, ...(productId ? { product_id: productId } : {}) }]),
      }])
      const [row] = await execute(ctx, 'account.move', 'read', [[id]], { fields: ['name'] }) || []
      return { externalId: String(id), number: row?.name && row.name !== '/' ? str(row.name) : undefined }
    }
    const id = await execute(ctx, 'sale.order', 'create', [{
      partner_id: partner, client_order_ref: deal.title,
      order_line: lines.map(l => [0, 0, { name: l.description, product_uom_qty: l.quantity, price_unit: l.unitPrice, ...(productId ? { product_id: productId } : {}) }]),
    }])
    const [row] = await execute(ctx, 'sale.order', 'read', [[id]], { fields: ['name'] }) || []
    return { externalId: String(id), number: row?.name ? str(row.name) : undefined }
  },

  async listWonDeals(ctx, since) {
    // crm.lead "won" = probability 100 / stage is_won. verify: is_won on crm.stage.
    const domain: unknown[] = [['type', '=', 'opportunity'], ['stage_id.is_won', '=', true]]
    if (since) domain.push(['date_closed', '>', since.replace('T', ' ').slice(0, 19)])
    const rows: any[] = await execute(ctx, 'crm.lead', 'search_read', [domain], { fields: ['name', 'expected_revenue', 'partner_id', 'email_from', 'phone', 'date_closed', 'company_currency'], limit: 200 }) || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    return rows.map(r => ({
      externalId: String(r.id), title: str(r.name), won: true, stage: 'won', closedAt: r.date_closed ? str(r.date_closed) : undefined,
      amount: { amount: Number(r.expected_revenue) || 0, currency: Array.isArray(r.company_currency) ? str(r.company_currency[1]) : '' },
      contact: { externalId: Array.isArray(r.partner_id) ? String(r.partner_id[0]) : '', name: Array.isArray(r.partner_id) ? str(r.partner_id[1]) : '', phone: normalizePhone(r.phone), email: r.email_from ? str(r.email_from) : undefined },
    }))
  },
}
