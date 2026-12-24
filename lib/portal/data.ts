// Customer portal — what one signed-in customer may see.
//
// STRICT ISOLATION: every query here starts from `own(...)`, which filters by
// the account (user_id) AND by this customer (contact_id, or the customer's
// own number for rows that only carry a phone). Nothing is ever selected by
// id alone. tests/extension-portal/portal-isolation.test.ts runs every loader
// against two accounts and two customers and checks nothing leaks.
//
// The DB is injected so the loaders can be tested with an in-memory fake.
import { phoneForms, type SectionMap } from './core'

// Structural type: the subset of the supabase-js query builder used here.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Db = { from: (table: string) => any }

export interface PortalScope {
  /** Account owner id. */
  userId: string
  /** The signed-in customer (contacts.id of that account). */
  contactId: string
  /** The customer's number, digits only. */
  phone: string
}

type Row = Record<string, any>

const rows = (r: { data: unknown; error: unknown }): Row[] => {
  if (r.error) throw r.error
  return (r.data as Row[] | null) || []
}

/** A query on `table` limited to this account and this customer. */
function own(db: Db, table: string, scope: PortalScope, select: string, by: { contact?: string; phone?: string } = { contact: 'contact_id' }) {
  let q = db.from(table).select(select).eq('user_id', scope.userId)
  if (by.contact) q = q.eq(by.contact, scope.contactId)
  else if (by.phone) q = q.in(by.phone, phoneForms(scope.phone))
  else throw new Error('portal query without a customer filter')
  return q
}

/** Rows linked by contact id, plus rows that only carry the customer's number. */
async function byContactOrPhone(db: Db, table: string, scope: PortalScope, select: string, phoneCol: string, order: string, limit: number, filter: (q: any) => any = q => q): Promise<Row[]> {
  const a = rows(await filter(own(db, table, scope, select, { contact: 'contact_id' })).order(order, { ascending: false }).limit(limit))
  const b = rows(await filter(own(db, table, scope, select, { phone: phoneCol })).is('contact_id', null).order(order, { ascending: false }).limit(limit))
  const seen = new Set<string>()
  return [...a, ...b].filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .sort((x, y) => String(y[order] || '').localeCompare(String(x[order] || ''))).slice(0, limit)
}

/** Missing table (migration not applied) → empty list instead of an error. */
async function soft<T>(fn: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const code = (e as { code?: string })?.code
    if (code === '42P01' || code === '42703' || code === 'PGRST205' || code === 'PGRST204') return empty
    throw e
  }
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

// ── Orders + payment links ───────────────────────────────────────────────────

export interface PortalOrder {
  id: string; number: number | null; status: string; payment_status: string; currency: string
  total: number; amount_paid: number; created_at: string; items: { name: string; quantity: number; line_total: number }[]
  pay_url: string | null
}

export async function loadOrders(db: Db, scope: PortalScope, limit = 30): Promise<PortalOrder[]> {
  return soft(async () => {
    const list = await byContactOrPhone(db, 'commerce_orders', scope,
      'id, number, status, payment_status, currency, total, amount_paid, created_at, contact_id, customer_phone', 'customer_phone', 'created_at', limit)
    if (!list.length) return []
    const ids = list.map(o => o.id)
    const items = rows(await db.from('commerce_order_items').select('order_id, name, quantity, line_total')
      .eq('user_id', scope.userId).in('order_id', ids))
    const now = Date.now()
    const pays = rows(await db.from('commerce_payments').select('order_id, url, status, expires_at, created_at')
      .eq('user_id', scope.userId).in('order_id', ids).eq('status', 'pending').order('created_at', { ascending: false }))
    return list.map(o => {
      const live = pays.find(p => p.order_id === o.id && p.url && (!p.expires_at || Date.parse(p.expires_at) > now))
      const open = !['paid', 'refunded'].includes(o.payment_status) && !['cancelled', 'returned'].includes(o.status)
      return {
        id: o.id, number: o.number ?? null, status: o.status, payment_status: o.payment_status, currency: o.currency,
        total: num(o.total), amount_paid: num(o.amount_paid), created_at: o.created_at,
        items: items.filter(i => i.order_id === o.id).map(i => ({ name: String(i.name || ''), quantity: num(i.quantity), line_total: num(i.line_total) })),
        pay_url: open && live ? String(live.url) : null,
      }
    })
  }, [])
}

// ── Invoices + receipts ──────────────────────────────────────────────────────

export interface PortalInvoice {
  id: string; kind: 'invoice' | 'receipt'; number: string | null; status: string; total: number | null; currency: string | null
  date: string; url: string | null
}

export async function loadInvoices(db: Db, scope: PortalScope, limit = 30): Promise<PortalInvoice[]> {
  // Invoices created in the account's accounting tool (lib/integrations).
  const invoices = await soft(async (): Promise<PortalInvoice[]> => {
    const recs = await byContactOrPhone(db, 'integration_records', scope, 'id, kind, data, stage, phone, contact_id, synced_at', 'phone', 'synced_at', limit, q => q.eq('kind', 'invoice'))
    return recs.map(r => {
      const d = (r.data || {}) as Row
      const url = typeof d.url === 'string' && /^https:\/\//.test(d.url) ? d.url : null // verify: provider invoice URLs are customer-viewable
      return {
        id: r.id, kind: 'invoice' as const, number: d.number ? String(d.number) : (d.reference ? String(d.reference) : null),
        status: String(r.stage || d.status || 'unknown'), total: d.total !== undefined ? num(d.total) : null,
        currency: d.currency ? String(d.currency) : null, date: r.synced_at, url,
      }
    })
  }, [] as PortalInvoice[])
  // Payment receipts: paid payments of this customer's orders.
  const receipts = await soft(async (): Promise<PortalInvoice[]> => {
    const orders = await byContactOrPhone(db, 'commerce_orders', scope, 'id, number, contact_id, customer_phone, created_at', 'customer_phone', 'created_at', 100)
    if (!orders.length) return []
    const pays = rows(await db.from('commerce_payments').select('id, order_id, amount, currency, status, reference_code, paid_at, created_at')
      .eq('user_id', scope.userId).in('order_id', orders.map(o => o.id)).eq('status', 'paid').order('created_at', { ascending: false }).limit(limit))
    return pays.map(p => {
      const o = orders.find(x => x.id === p.order_id)
      return {
        id: p.id, kind: 'receipt' as const, number: p.reference_code ? String(p.reference_code) : (o?.number ? `#${o.number}` : null),
        status: 'paid', total: num(p.amount), currency: p.currency || null, date: p.paid_at || p.created_at, url: null,
      }
    })
  }, [] as PortalInvoice[])
  return [...invoices, ...receipts].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit)
}

// ── Quotes ────────────────────────────────────────────────────────────────────

export interface PortalQuote { id: string; number: string | null; title: string | null; status: string; total: number; currency: string; valid_until: string | null; created_at: string; token: string | null }

export async function loadQuotes(db: Db, scope: PortalScope, limit = 30): Promise<PortalQuote[]> {
  return soft(async () => {
    const list = await byContactOrPhone(db, 'quotes', scope, '*', 'customer_phone', 'created_at', limit)
    return list.filter(q => q.status !== 'draft' && q.public_token).map(q => ({
      id: q.id, number: q.number ? String(q.number) : null, title: q.title || null, status: q.status,
      total: num(q.total), currency: q.currency || 'USD', valid_until: q.valid_until || null, created_at: q.created_at,
      token: q.public_token ? String(q.public_token) : null,
    }))
  }, [])
}

// ── Tickets ───────────────────────────────────────────────────────────────────

export interface PortalTicket { id: string; number: number | null; subject: string; status: string; created_at: string; updated_at: string | null }
export interface PortalTicketMessage { id: string; from: 'customer' | 'business'; body: string; created_at: string }

export async function loadTickets(db: Db, scope: PortalScope, limit = 30): Promise<PortalTicket[]> {
  return soft(async () => rows(await own(db, 'helpdesk_tickets', scope, 'id, number, subject, status, created_at, updated_at')
    .order('created_at', { ascending: false }).limit(limit))
    .map(t => ({ id: t.id, number: t.number ?? null, subject: String(t.subject || ''), status: t.status, created_at: t.created_at, updated_at: t.updated_at || null })), [])
}

/**
 * One ticket of this customer with its public thread (internal notes are never
 * returned). The description only when the customer opened the ticket here: in
 * every other ticket the team wrote it, for itself.
 */
export async function loadTicketThread(db: Db, scope: PortalScope, ticketId: string): Promise<{ ticket: PortalTicket & { description: string | null }; messages: PortalTicketMessage[] } | null> {
  const t = rows(await own(db, 'helpdesk_tickets', scope, 'id, number, subject, description, source, tags, status, created_at, updated_at').eq('id', ticketId).limit(1))[0]
  if (!t) return null
  const fromCustomer = t.source === 'api' && Array.isArray(t.tags) && t.tags.includes('portal')
  const events = rows(await db.from('helpdesk_ticket_events').select('id, type, body, data, actor_id, created_at')
    .eq('user_id', scope.userId).eq('ticket_id', t.id).in('type', ['comment']).order('created_at', { ascending: true }).limit(200))
  return {
    ticket: { id: t.id, number: t.number ?? null, subject: String(t.subject || ''), description: (fromCustomer && t.description) || null, status: t.status, created_at: t.created_at, updated_at: t.updated_at || null },
    messages: events.filter(e => e.body).map(e => ({
      id: e.id, body: String(e.body), created_at: e.created_at,
      from: (e.data as Row | null)?.from === 'customer' ? 'customer' as const : 'business' as const,
    })),
  }
}

// ── Appointments ──────────────────────────────────────────────────────────────

export interface PortalAppointment { id: string; status: string; starts_at: string; ends_at: string; service: string | null; staff: string | null; manage_token: string | null; price: number; currency: string | null }

export async function loadAppointments(db: Db, scope: PortalScope, limit = 30): Promise<PortalAppointment[]> {
  return soft(async () => {
    const list = await byContactOrPhone(db, 'appointments', scope, 'id, status, starts_at, ends_at, service_id, staff_id, manage_token, price, currency, contact_id, customer_phone', 'customer_phone', 'starts_at', limit)
    const svcIds = Array.from(new Set(list.map(a => a.service_id).filter(Boolean)))
    const staffIds = Array.from(new Set(list.map(a => a.staff_id).filter(Boolean)))
    const services = svcIds.length ? rows(await db.from('appointment_services').select('id, name').eq('user_id', scope.userId).in('id', svcIds)) : []
    const staff = staffIds.length ? rows(await db.from('appointment_staff').select('id, name').eq('user_id', scope.userId).in('id', staffIds)) : []
    return list.filter(a => a.status !== 'pending_payment' || Date.parse(a.starts_at) > Date.now()).map(a => ({
      id: a.id, status: a.status, starts_at: a.starts_at, ends_at: a.ends_at,
      service: services.find(s => s.id === a.service_id)?.name || null, staff: staff.find(s => s.id === a.staff_id)?.name || null,
      manage_token: a.manage_token || null, price: num(a.price), currency: a.currency || null,
    }))
  }, [])
}

// ── Warranties ────────────────────────────────────────────────────────────────

export interface PortalWarranty { id: string; product_name: string; serial_number: string | null; starts_on: string | null; expires_on: string | null; status: string }

export async function loadWarranties(db: Db, scope: PortalScope, limit = 50): Promise<PortalWarranty[]> {
  return soft(async () => rows(await own(db, 'warranties', scope, 'id, product_name, serial_number, starts_on, expires_on, status')
    .neq('status', 'void').order('expires_on', { ascending: false }).limit(limit))
    .map(w => ({ id: w.id, product_name: String(w.product_name || ''), serial_number: w.serial_number || null, starts_on: w.starts_on || null, expires_on: w.expires_on || null, status: w.status })), [])
}

// ── Files shared with the customer ───────────────────────────────────────────

export interface PortalFile { id: string; name: string; mime_type: string; size_bytes: number; category: string; created_at: string }

export async function loadFiles(db: Db, scope: PortalScope, limit = 100): Promise<PortalFile[]> {
  return soft(async () => rows(await own(db, 'contact_files', scope, 'id, name, mime_type, size_bytes, category, created_at')
    .eq('shared_with_customer', true).order('created_at', { ascending: false }).limit(limit))
    .map(f => ({ id: f.id, name: String(f.name), mime_type: String(f.mime_type || 'application/octet-stream'), size_bytes: num(f.size_bytes), category: String(f.category || 'other'), created_at: f.created_at })), [])
}

/** Storage location of one shared file of this customer (for the download redirect). */
export async function fileForDownload(db: Db, scope: PortalScope, fileId: string): Promise<{ name: string; storage_path: string | null; external_url: string | null } | null> {
  const f = rows(await own(db, 'contact_files', scope, 'id, name, storage_path, external_url').eq('shared_with_customer', true).eq('id', fileId).limit(1))[0]
  return f ? { name: String(f.name), storage_path: f.storage_path || null, external_url: f.external_url || null } : null
}

// ── Loyalty ───────────────────────────────────────────────────────────────────

export interface PortalLoyalty { points_balance: number; lifetime_points: number; recent: { points: number; type: string; note: string | null; created_at: string }[] }

export async function loadLoyalty(db: Db, scope: PortalScope): Promise<PortalLoyalty | null> {
  return soft(async () => {
    const acct = rows(await own(db, 'loyalty_accounts', scope, 'id, points_balance, lifetime_points', { phone: 'phone' }).limit(1))[0]
    if (!acct) return null
    const tx = rows(await db.from('loyalty_transactions').select('points, kind, note, created_at')
      .eq('user_id', scope.userId).eq('account_id', acct.id).order('created_at', { ascending: false }).limit(10))
    return {
      points_balance: num(acct.points_balance), lifetime_points: num(acct.lifetime_points),
      recent: tx.map(t => ({ points: num(t.points), type: String(t.kind || ''), note: t.note || null, created_at: t.created_at })),
    }
  }, null)
}

// ── Profile ───────────────────────────────────────────────────────────────────

export interface PortalProfile { name: string | null; phone: string; email: string | null; opted_out: boolean }

export async function loadProfile(db: Db, scope: PortalScope): Promise<PortalProfile | null> {
  const c = rows(await db.from('contacts').select('id, name, phone, email, opted_out').eq('user_id', scope.userId).eq('id', scope.contactId).limit(1))[0]
  return c ? { name: c.name || null, phone: scope.phone, email: c.email || null, opted_out: c.opted_out === true } : null
}

// ── Everything at once ───────────────────────────────────────────────────────

export interface PortalData {
  profile: PortalProfile | null
  orders?: PortalOrder[]; invoices?: PortalInvoice[]; quotes?: PortalQuote[]; tickets?: PortalTicket[]
  appointments?: PortalAppointment[]; warranties?: PortalWarranty[]; files?: PortalFile[]; loyalty?: PortalLoyalty | null
}

export async function loadPortalData(db: Db, scope: PortalScope, sections: SectionMap): Promise<PortalData> {
  const [profile, orders, invoices, quotes, tickets, appointments, warranties, files, loyalty] = await Promise.all([
    loadProfile(db, scope),
    sections.orders ? loadOrders(db, scope) : undefined,
    sections.invoices ? loadInvoices(db, scope) : undefined,
    sections.quotes ? loadQuotes(db, scope) : undefined,
    sections.tickets ? loadTickets(db, scope) : undefined,
    sections.appointments ? loadAppointments(db, scope) : undefined,
    sections.warranties ? loadWarranties(db, scope) : undefined,
    sections.files ? loadFiles(db, scope) : undefined,
    sections.loyalty ? loadLoyalty(db, scope) : undefined,
  ])
  const out: PortalData = { profile }
  if (orders) out.orders = orders
  if (invoices) out.invoices = invoices
  if (quotes) out.quotes = quotes
  if (tickets) out.tickets = tickets
  if (appointments) out.appointments = appointments
  if (warranties) out.warranties = warranties
  if (files) out.files = files
  if (sections.loyalty) out.loyalty = loyalty ?? null
  return out
}
