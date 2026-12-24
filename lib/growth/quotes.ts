// Quotes (roadmap #56) — database side.
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { hiddenLink, type RecordAccess } from '@/lib/governance/scope'
import { phoneVariants } from '@/lib/wa-smart-send'
import { enteredPhone } from './api'
import { digits, randomCode } from './core/loyalty-core'
import { computeQuoteTotals, formatQuoteNumber, isExpired, liveStatus, unnamedLines, type DiscountType } from './core/quote-math'
import { formatMoney } from '@/lib/commerce/money'
import { insertCodedNotification } from '@/lib/notification-codes'
import { teamAudience } from '@/lib/team-recipients'
import { firstName, renderTemplate } from './core/text'
import { createOrderFromQuote, markDealWon } from './adapters'
import { isGrowthLang, textFor, type GrowthLang } from './messages'
import { findContact, sendGrowthMessage } from './send'
import { publicBaseUrl } from './urls'
import { companyName, loadSettings, type GrowthSettings } from './settings'
import { selectAll } from '@/lib/reports/server'

const db = () => supabaseAdmin()

export interface QuoteRow {
  id: string; user_id: string; number: string; title: string | null
  contact_id: string | null; deal_id: string | null; order_id: string | null
  customer_name: string | null; customer_phone: string | null; customer_email: string | null; customer_company: string | null
  language: GrowthLang; currency: string; items: Array<{ name: string; description: string; qty: number; unit_price: number; discount_pct: number; tax_pct: number; net: number }>
  discount_type: DiscountType; discount_value: number; subtotal: number; discount_total: number; tax_total: number; total: number
  valid_until: string | null; terms: string | null; notes: string | null
  status: 'draft' | 'sent' | 'viewed' | 'accepted' | 'declined' | 'expired'; accept_action: 'none' | 'create_order' | 'win_deal'
  public_token: string; sent_at: string | null; first_viewed_at: string | null; last_viewed_at: string | null
  view_count: number; view_seconds: number; accepted_at: string | null; declined_at: string | null
  decision_name: string | null; decline_reason: string | null; created_by: string | null; created_at: string; updated_at: string
  /** Why accepting the quote did not create the order / win the deal; null = it did. 'deal_currency' = won, its value kept. */
  accept_error?: string | null
}

export const quoteLink = (token: string) => `${publicBaseUrl()}/q/${token}`

const s = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validated editable fields of a quote (create / update body). */
export function quoteFields(body: Record<string, unknown>, settings: GrowthSettings) {
  const discountType: DiscountType = body.discount_type === 'percent' || body.discount_type === 'fixed' ? body.discount_type : 'none'
  const code = s(body.currency, 3).toUpperCase()
  const currency = /^[A-Z]{3}$/.test(code) ? code : settings.quotes.currency
  const totals = computeQuoteTotals(body.items, discountType, body.discount_value, currency)
  const valid = s(body.valid_until, 10)
  const lang = s(body.language, 2)
  return {
    title: s(body.title, 200) || null,
    contact_id: typeof body.contact_id === 'string' && UUID.test(body.contact_id) ? body.contact_id : null,
    deal_id: typeof body.deal_id === 'string' && UUID.test(body.deal_id) ? body.deal_id : null,
    customer_name: s(body.customer_name, 160) || null,
    customer_phone: digits(body.customer_phone).slice(0, 20) || null,
    customer_email: s(body.customer_email, 200) || null,
    customer_company: s(body.customer_company, 160) || null,
    language: isGrowthLang(lang) ? lang : settings.messaging.default_language,
    currency,
    items: totals.items,
    discount_type: discountType,
    discount_value: discountType === 'none' ? 0 : Math.max(0, Number(body.discount_value) || 0),
    subtotal: totals.subtotal, discount_total: totals.discount_total, tax_total: totals.tax_total, total: totals.total,
    valid_until: /^\d{4}-\d{2}-\d{2}$/.test(valid) ? valid : null,
    terms: s(body.terms, 4000) || null,
    notes: s(body.notes, 2000) || null,
    accept_action: body.accept_action === 'create_order' || body.accept_action === 'win_deal' ? body.accept_action : 'none',
  }
}

/**
 * The contact a quote belongs to: the chosen one as long as the number is theirs,
 * else the contact with this number (none when the person may not see that one).
 */
async function contactFor(userId: string, q: { contact_id: string | null; customer_phone: string | null }, access?: RecordAccess): Promise<string | null> {
  if (q.contact_id) {
    const { data, error } = await db().from('contacts').select('phone').eq('id', q.contact_id).eq('user_id', userId).maybeSingle()
    if (error) return q.contact_id
    if (data && (!q.customer_phone || phoneVariants(q.customer_phone).includes(String(data.phone)) || digits(data.phone) === q.customer_phone)) return q.contact_id
  }
  const found = q.customer_phone ? (await findContact(userId, q.customer_phone))?.id : null
  return found && !(access && await hiddenLink(access, { contact: found })) ? found : null
}

/** quoteFields() with the number as it can be reached and the contact it belongs to. */
export async function quoteRow(userId: string, body: Record<string, unknown>, settings: GrowthSettings, access?: RecordAccess) {
  const fields = quoteFields(body, settings)
  fields.customer_phone = (await enteredPhone(userId, fields.customer_phone)).slice(0, 20) || fields.customer_phone
  fields.contact_id = await contactFor(userId, fields, access)
  return fields
}

export interface QuoteProblem { error: string; code: string; line?: number }

/** What a person must finish before a quote can be saved. */
export function quoteProblem(body: Record<string, unknown>): QuoteProblem | null {
  const [line] = unnamedLines(body.items)
  if (line) return { error: `Add a name to line ${line}`, code: 'item_no_name', line }
  if (body.accept_action === 'win_deal' && !(typeof body.deal_id === 'string' && UUID.test(body.deal_id))) return { error: 'Choose the deal to mark as won', code: 'deal_required' }
  return null
}

/** Everything the customer sees and agrees to: another version = the page he has open is out of date. */
export function quoteVersion(q: QuoteRow): string {
  const items = (q.items || []).map(i => [i.name, i.description, i.qty, i.unit_price, i.discount_pct, i.tax_pct, i.net])
  const seen = [q.title, q.currency, items, q.discount_type, q.discount_value, q.subtotal, q.discount_total, q.tax_total, q.total, q.valid_until, q.terms, q.notes]
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 16)
}

/** The quote was changed after it was last sent (for pages opened before they sent a version). */
const editedSinceSent = (q: QuoteRow) => !q.sent_at || Date.parse(q.updated_at) - Date.parse(q.sent_at) > 1000

/** Is there a quote with this number? */
export async function numberUsed(userId: string, number: string): Promise<boolean> {
  const { count, error } = await db().from('quotes').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('number', number)
  if (error) throw error
  return !!count
}

/** The highest counter among the quotes with this prefix. */
async function highestNumber(userId: string, prefix: string): Promise<number> {
  const rows = await selectAll<{ number: string }>(db().from('quotes').select('number').eq('user_id', userId).order('id'))
  return rows.reduce((max, r) => {
    const n = r.number.startsWith(prefix) && /^\d{1,9}$/.test(r.number.slice(prefix.length)) ? Number(r.number.slice(prefix.length)) : 0
    return Math.max(max, n)
  }, 0)
}

/** Allocate the next number. A counter that is behind goes on after the highest number with its prefix. */
export async function nextQuoteNumber(userId: string): Promise<string> {
  const { saveSettings } = await import('./settings')
  const settings = await loadSettings(userId)
  const { prefix, next_number } = settings.quotes
  let n = next_number
  if (await numberUsed(userId, formatQuoteNumber(prefix, n))) n = Math.max(n, await highestNumber(userId, formatQuoteNumber(prefix, 1).slice(0, -4))) + 1
  await saveSettings(userId, { quotes: { next_number: n + 1 } })
  return formatQuoteNumber(prefix, n)
}

export async function quotesThisMonth(userId: string): Promise<number> {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0)
  const { count } = await db().from('quotes').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', start.toISOString())
  return count || 0
}

export async function createQuote(userId: string, body: Record<string, unknown>, createdBy?: string | null, access?: RecordAccess): Promise<QuoteRow> {
  const settings = await loadSettings(userId)
  const fields = await quoteRow(userId, body, settings, access)
  if (!fields.valid_until) fields.valid_until = new Date(Date.now() + settings.quotes.valid_days * 86_400_000).toISOString().slice(0, 10)
  if (body.terms === undefined) fields.terms = settings.quotes.terms[fields.language] || settings.quotes.terms.en || null
  // Without a deal there is none to win.
  if (!body.accept_action) fields.accept_action = settings.quotes.accept_action === 'win_deal' && !fields.deal_id ? 'none' : settings.quotes.accept_action
  for (let i = 0; i < 3; i++) {
    const number = await nextQuoteNumber(userId)
    const { data, error } = await db().from('quotes').insert({
      user_id: userId, number, ...fields, public_token: randomCode(24).toLowerCase(), status: 'draft', created_by: createdBy || null,
    }).select('*').single()
    if (!error) return data as QuoteRow
    if (error.code !== '23505') throw error
  }
  throw new Error('quote_number_clash')
}

/** Expire sent / viewed quotes past their validity date (lazy, when read). */
export function withLiveStatus(q: QuoteRow): QuoteRow {
  return { ...q, status: liveStatus(q) as QuoteRow['status'] }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any

/** Limits a quotes query to one live status: liveStatus() as a filter. */
export function whereLiveStatus<T extends Query>(query: T, status: string): T {
  const q: Query = query
  const today = new Date().toISOString().slice(0, 10)
  if (status === 'expired') return q.or(`status.eq.expired,and(status.in.(sent,viewed),valid_until.lt.${today})`)
  const same = q.eq('status', status)
  return status === 'sent' || status === 'viewed' ? same.or(`valid_until.is.null,valid_until.gte.${today}`) : same
}

export async function sendQuote(q: QuoteRow, sentBy?: string | null): Promise<{ ok: boolean; error?: string; code?: string }> {
  if (!q.customer_phone) return { ok: false, code: 'no_phone', error: 'The quote has no customer phone number' }
  if (!q.items.length) return { ok: false, code: 'no_items', error: 'Add at least one line item' }
  if (isExpired(q.valid_until)) return { ok: false, code: 'quote_expired', error: 'The quote is past its validity date. Choose a new date first.' }
  const settings = await loadSettings(q.user_id)
  const company = await companyName(q.user_id, settings)
  const text = renderTemplate(textFor('quote_send', q.language, settings.quotes.message), {
    name: firstName(q.customer_name), number: q.number, company, link: quoteLink(q.public_token),
    total: formatMoney(q.total, q.currency, q.language), valid_until: q.valid_until || '',
  })
  const r = await sendGrowthMessage({ userId: q.user_id, phone: q.customer_phone, text, settings, contactId: await contactFor(q.user_id, q), kind: 'quote' })
  if (!r.ok) return { ok: false, code: r.code, error: r.error }
  const now = new Date().toISOString()
  await db().from('quotes').update({ sent_at: now, updated_at: now }).eq('id', q.id)
  await db().from('quotes').update({ status: 'sent' }).eq('id', q.id).in('status', ['draft', 'expired'])
  void sentBy
  return { ok: true }
}

export async function findQuoteByToken(token: string): Promise<QuoteRow | null> {
  if (!/^[a-z0-9]{16,40}$/.test(String(token || ''))) return null
  const { data } = await db().from('quotes').select('*').eq('public_token', token).maybeSingle()
  return (data as QuoteRow) || null
}

/** A view session of the public page: started (returns its id) or a ping (seconds so far). */
export async function recordView(q: QuoteRow, p: { viewId?: string | null; seconds?: number; device?: string | null; ipHash?: string | null }): Promise<string | null> {
  const now = new Date().toISOString()
  if (p.viewId && UUID.test(p.viewId)) {
    const secs = Math.max(0, Math.min(6 * 3600, Math.floor(Number(p.seconds) || 0)))
    const { data: v } = await db().from('quote_views').select('id, seconds').eq('id', p.viewId).eq('quote_id', q.id).maybeSingle()
    if (!v) return null
    const delta = Math.max(0, secs - (Number(v.seconds) || 0))
    if (delta > 0) {
      await db().from('quote_views').update({ seconds: secs, last_ping_at: now }).eq('id', v.id)
      const { data: cur } = await db().from('quotes').select('view_seconds').eq('id', q.id).maybeSingle()
      await db().from('quotes').update({ view_seconds: (Number(cur?.view_seconds) || 0) + delta, last_viewed_at: now }).eq('id', q.id)
    }
    return v.id
  }
  const { data: view } = await db().from('quote_views').insert({ quote_id: q.id, user_id: q.user_id, device: p.device || null, ip_hash: p.ipHash || null }).select('id').single()
  await db().from('quotes').update({
    view_count: (q.view_count || 0) + 1, last_viewed_at: now, first_viewed_at: q.first_viewed_at || now,
  }).eq('id', q.id)
  if (q.status === 'sent') await db().from('quotes').update({ status: 'viewed' }).eq('id', q.id).eq('status', 'sent')
  return view?.id || null
}

/**
 * What accepting the quote sets off: its order, or its deal marked won. What
 * did not work is kept on the quote, where the editor shows it. Running it
 * again never makes a second order.
 */
export async function runAcceptAction(q: QuoteRow): Promise<{ action: string; error: string | null }> {
  let action = 'none'
  let error: string | null = null
  if (q.accept_action === 'win_deal') {
    if (!q.deal_id) error = 'no_deal'
    else {
      const r = await markDealWon({ userId: q.user_id, dealId: q.deal_id, amount: q.total, currency: q.currency, quoteId: q.id })
      action = r.ok ? 'deal_won' : `deal_${r.reason}`
      error = !r.ok ? 'deal_failed' : r.code || null
    }
  } else if (q.accept_action === 'create_order') {
    const r = await createOrderFromQuote({
      userId: q.user_id, quoteId: q.id, number: q.number, contactId: q.contact_id,
      customer: { name: q.customer_name || '', phone: q.customer_phone || '', email: q.customer_email || '' },
      currency: q.currency, language: q.language, items: q.items.map(i => ({ name: i.name, qty: i.qty, unit_price: i.unit_price, net: i.net, tax_pct: i.tax_pct })),
      discount_total: q.discount_total, tax_total: q.tax_total,
    })
    action = r.ok ? 'order_created' : `order_${r.reason}`
    if (r.ok && r.id) await db().from('quotes').update({ order_id: r.id }).eq('id', q.id)
    if (!r.ok) {
      error = r.code || 'order_failed'
      console.error('[growth/quotes] order from quote:', r.error)
    }
  }
  if (error !== (q.accept_error ?? null)) await db().from('quotes').update({ accept_error: error }).eq('id', q.id)
  return { action, error }
}

/** Bell for the owner and the member who made the quote. */
async function tellAcceptFailed(q: QuoteRow): Promise<void> {
  const to = new Set([q.user_id])
  if (q.created_by && q.created_by !== q.user_id) (await teamAudience(q.user_id, 'growth', null, [q.created_by]).catch(() => null))?.allowed.forEach(id => to.add(id))
  const params = { number: q.number, name: q.customer_name || q.customer_phone || '', total: formatMoney(q.total, q.currency, 'en') }
  for (const userId of to) {
    await insertCodedNotification({
      userId, type: 'warning', code: 'quote_accept_failed', params, title: `Quote ${q.number}: action needed`,
      body: `${params.name} accepted it (${params.total}), but the order could not be created or the deal updated. Open the quote to finish it.`, link: `/dashboard/quotes/${q.id}`,
    })
  }
}

/** Customer decision on the public page. Accept runs the quote's accept action through the adapters. */
export async function decideQuote(q: QuoteRow, p: { decision: 'accept' | 'decline'; name?: string; reason?: string; version?: string }): Promise<{ ok: boolean; code?: string; action?: string }> {
  const live = withLiveStatus(q)
  if (live.status === 'expired') return { ok: false, code: 'expired' }
  if (live.status === 'accepted' || live.status === 'declined') return { ok: false, code: 'already_decided' }
  if (live.status === 'draft') return { ok: false, code: 'not_sent' }
  if (p.version ? p.version !== quoteVersion(q) : editedSinceSent(q)) return { ok: false, code: 'quote_changed' }
  const now = new Date().toISOString()
  const update = p.decision === 'accept'
    ? { status: 'accepted', accepted_at: now, decision_name: s(p.name, 120) || null }
    : { status: 'declined', declined_at: now, decline_reason: s(p.reason, 1000) || null, decision_name: s(p.name, 120) || null }
  const { data: claimed } = await db().from('quotes').update({ ...update, updated_at: now }).eq('id', q.id).eq('updated_at', q.updated_at).in('status', ['sent', 'viewed']).select('id').maybeSingle()
  if (!claimed) {
    const { data: now } = await db().from('quotes').select('status').eq('id', q.id).maybeSingle()
    return { ok: false, code: now && ['sent', 'viewed'].includes(now.status) ? 'quote_changed' : 'already_decided' }
  }
  if (p.decision === 'decline') return { ok: true }

  const { action, error } = await runAcceptAction(q)
  const failed = !!error && error !== 'no_deal' && error !== 'deal_currency'
  if (failed) await tellAcceptFailed(q)

  // Tell the account owner (on their own WhatsApp number, from the account's number).
  try {
    const settings = await loadSettings(q.user_id)
    if (settings.quotes.notify_owner) {
      const { data: owner } = await db().from('users').select('phone, language').eq('id', q.user_id).maybeSingle()
      const phone = digits((owner as { phone?: string } | null)?.phone)
      if (phone.length >= 7) {
        const lang = isGrowthLang((owner as { language?: string } | null)?.language) ? (owner as { language: GrowthLang }).language : settings.messaging.default_language
        const text = renderTemplate(textFor('quote_accepted_owner', lang), { number: q.number, name: q.customer_name || q.customer_phone || '', total: formatMoney(q.total, q.currency, lang) })
        await sendGrowthMessage({ userId: q.user_id, phone, text: failed ? `${text}\n${textFor('quote_accept_failed_owner', lang)}` : text, settings, kind: 'quote_accepted_owner' })
      }
    }
  } catch (e) { console.error('[growth/quotes] owner notice:', (e as Error)?.message) }
  return { ok: true, action }
}
