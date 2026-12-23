// Odoo external API over JSON-RPC ({url}/jsonrpc): common.login + object.execute_kw.
// The API key (Preferences → Account Security → New API key) is used as the password.
// verify: Odoo 19 adds the JSON-2 API (/json/2); /jsonrpc remains available but is deprecated there.
import type { ConnectorContext, CrmConnector, InvoiceLine, NormalizedCustomer, NormalizedDeal } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, nameless, normalizePhone, str } from '../util'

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
    // AccessDenied = wrong login or key; AccessError = this user has no right to this one model or record.
    const name = str(r.data.error.data?.name)
    const code = /AccessDenied|SessionExpired/i.test(name) ? 'auth_failed' : /AccessError/i.test(name) ? 'forbidden'
      : !name && /denied|authenticat|password|login/i.test(msg) ? 'auth_failed' : 'provider_error'
    throw new ConnectorError(code, `Odoo ${method} failed`, 400, msg.slice(0, 300))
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

const withMobile = new WeakMap<ConnectorContext, Promise<boolean>>()
/** Odoo 19 has no res.partner.mobile any more; asking for a field that does not exist fails the whole request. */
function hasMobile(ctx: ConnectorContext): Promise<boolean> {
  let known = withMobile.get(ctx)
  if (!known) {
    known = execute(ctx, 'res.partner', 'fields_get', [['mobile']], { attributes: ['type'] }).then(f => !!f?.mobile)
    known.catch(() => withMobile.delete(ctx))
    withMobile.set(ctx, known)
  }
  return known
}
const fields = async (ctx: ConnectorContext) => ['name', 'phone', ...(await hasMobile(ctx) ? ['mobile'] : []), 'email', 'create_date', 'write_date']

/** The partner with this phone, however it is written there ("+20 100 123 4567"), else with this email. */
async function findPartner(ctx: ConnectorContext, c: NormalizedCustomer): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const read = async (domain: unknown[]) => (await execute(ctx, 'res.partner', 'search_read', [domain], { fields: await fields(ctx), limit: 20, order: 'id asc' }) || []) as any[] // eslint-disable-line @typescript-eslint/no-explicit-any
  if (/^\d{1,9}$/.test(c.externalId)) {
    const [known] = await read([['id', '=', Number(c.externalId)]])
    if (known) return known
  }
  if (c.phone) {
    const tail = c.phone.slice(-9)
    const spaced = tail.split('').join('%') // anything may stand between the digits
    const rows = await read(await hasMobile(ctx) ? ['|', ['mobile', 'ilike', spaced], ['phone', 'ilike', spaced]] : [['phone', 'ilike', spaced]])
    const hit = rows.find(p => [p.mobile, p.phone].some(v => v && str(v).replace(/\D/g, '').endsWith(tail)))
    if (hit) return hit
  }
  return c.email ? (await read([['email', '=ilike', c.email]]))[0] : undefined
}

function toCustomer(p: any, cc?: string): NormalizedCustomer { // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    externalId: String(p.id), name: str(p.name), phone: normalizePhone(p.mobile || p.phone, cc), email: p.email ? str(p.email) : undefined,
    createdAt: p.create_date ? str(p.create_date) : undefined, updatedAt: p.write_date ? str(p.write_date) : undefined,
  }
}

async function partnerFor(ctx: ConnectorContext, c: NormalizedCustomer): Promise<number> {
  // The id of a deal's contact is not Odoo's: the contact is found by phone or email.
  return Number((await connector.upsertContact(ctx, { ...c, externalId: '' })).externalId)
}

export const connector: CrmConnector = {
  async verify(ctx) {
    const id = await uid(ctx)
    const { url, db } = cfg(ctx)
    const host = url.replace(/^https:\/\//, '')
    // Every Odoo has a user 2 in a database that may have the same name elsewhere.
    return { accountId: `${host}:${db}:${id}`, accountName: host }
  },

  async listContacts(ctx, cursor, since) {
    const offset = Number(cursor) || 0
    const domain: unknown[] = [['type', '=', 'contact']]
    if (since) domain.push(['write_date', '>', since.replace('T', ' ').slice(0, 19)])
    const rows: any[] = await execute(ctx, 'res.partner', 'search_read', [domain], { fields: await fields(ctx), limit: 200, offset, order: 'id asc' }) || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    return { items: rows.map(r => toCustomer(r, ctx.countryCode)), next: rows.length >= 200 ? String(offset + 200) : null }
  },

  async upsertContact(ctx, c, opts) {
    const mobile = await hasMobile(ctx) ? 'mobile' : 'phone'
    const found = await findPartner(ctx, c)
    if (found) {
      // The person's own name in Odoo stays: a WhatsApp nickname must not replace it.
      const vals: Record<string, unknown> = {}
      if (c.name && nameless(found.name)) vals.name = c.name
      if (c.phone && !found.mobile && !found.phone) vals[mobile] = `+${c.phone}`
      if (c.email && (!found.email || opts?.newEmail) && c.email !== found.email) vals.email = c.email
      if (Object.keys(vals).length) await execute(ctx, 'res.partner', 'write', [[found.id], vals])
      return { externalId: String(found.id) }
    }
    const id = await execute(ctx, 'res.partner', 'create', [{
      name: c.name || c.email || `+${c.phone}`, ...(c.phone ? { [mobile]: `+${c.phone}` } : {}), ...(c.email ? { email: c.email } : {}),
    }])
    return { externalId: String(id) }
  },

  async createSaleOrder(ctx, deal: NormalizedDeal, lines: InvoiceLine[]) {
    const s = ctx.settings as Record<string, string>
    if (!deal.contact) throw new ConnectorError('invalid_input', 'deal_no_contact')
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
    const rows: any[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let offset = 0; offset < 5000; offset += 200) {
      const page = await execute(ctx, 'crm.lead', 'search_read', [domain], {
        fields: ['name', 'expected_revenue', 'partner_id', 'email_from', 'phone', 'date_closed', 'company_currency'], limit: 200, offset, order: 'date_closed asc, id asc',
      }) || []
      rows.push(...page)
      if (page.length < 200) break
    }
    // An opportunity often has only its customer, whose own record has the number.
    const ids = Array.from(new Set(rows.filter(r => !r.phone && Array.isArray(r.partner_id)).map(r => Number(r.partner_id[0]))))
    const people = new Map<string, NormalizedCustomer>()
    for (let i = 0; i < ids.length; i += 200) {
      const found = await execute(ctx, 'res.partner', 'search_read', [[['id', 'in', ids.slice(i, i + 200)]]], { fields: await fields(ctx) }) || []
      for (const p of found) people.set(String(p.id), toCustomer(p, ctx.countryCode))
    }
    const contact = (r: any): NormalizedCustomer | undefined => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const [id, name] = Array.isArray(r.partner_id) ? r.partner_id : ['', '']
      const known = people.get(String(id))
      const c = { externalId: String(id), name: str(name), phone: normalizePhone(r.phone, ctx.countryCode) || known?.phone || '', email: (r.email_from ? str(r.email_from) : '') || known?.email }
      return c.name || c.phone || c.email ? c : undefined
    }
    return rows.map(r => ({
      externalId: String(r.id), title: str(r.name), won: true, stage: 'won', closedAt: r.date_closed ? str(r.date_closed) : undefined,
      amount: { amount: Number(r.expected_revenue) || 0, currency: Array.isArray(r.company_currency) ? str(r.company_currency[1]) : '' },
      contact: contact(r),
    }))
  },
}
