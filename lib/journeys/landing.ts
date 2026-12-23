// Landing pages & link-in-bio (#115) — server side: CRUD, publish, analytics,
// the public page data and lead capture. Scoped to the account owner.
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { checkPlanLimit, hitRateLimit } from '@/lib/middleware'
import { insertCodedNotification } from '@/lib/notification-codes'
import { knownFields, nameFields } from '@/lib/crm/import-fields'
import { isLatinName, slugKey } from '@/lib/crm-objects/core'
import { upsertContactFromCustomer } from '@/lib/integrations/server'
import { normalizePhone, phoneProblem } from '@/lib/integrations/util'
import { loadSettings } from '@/lib/crm-qw/server'
import { accountCountryCode } from '@/lib/country-code'
import { recordContactSource } from '@/lib/crm/source'
import { createDeal } from '@/lib/crm/deals'
import { journeyAccess, underLimit, type JourneyAccess } from './plan'
import { HttpError, check, str, type DB } from './server'
import { fireJourneyEvent } from './runtime'
import {
  PAGE_TEMPLATES, RESERVED_SLUGS, SLUG_RE, linkProblems, ownSeoTitle, pageLink, sanitizeBlocks, sanitizeSeo, sanitizeTheme, slugify, templateBlocks,
  type Block, type FormField, type KnownKey, type PageTemplate,
} from './landing-blocks'

export const PAGE_COLS = 'id, kind, published_kind, slug, title, status, template, language, theme, seo, blocks, published_at, views, clicks, leads, created_at, updated_at'
const LANGS = ['en', 'ar', 'fr', 'tr']

export function publicPath(kind: string, slug: string) { return `/${kind === 'bio' ? 'bio' : 'p'}/${slug}` }

export async function listPages(db: DB, userId: string) {
  return check(await db.from('landing_pages').select(PAGE_COLS).eq('user_id', userId).order('updated_at', { ascending: false }).limit(200)) as Array<Record<string, unknown>>
}

async function slugFree(db: DB, slug: string, exceptId?: string) {
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) return false
  let q = db.from('landing_pages').select('id').eq('slug', slug)
  if (exceptId) q = q.neq('id', exceptId)
  const { data } = await q.limit(1)
  return !data?.length
}

async function uniqueSlug(db: DB, base: string): Promise<string> {
  let root = slugify(base) || 'page'
  if (root.length < 3) root = `${root}-page`
  root = root.slice(0, 40).replace(/-+$/, '')
  if (await slugFree(db, root)) return root
  for (let i = 2; i < 50; i++) { const c = `${root}-${i}`; if (await slugFree(db, c)) return c }
  return `${root}-${Date.now().toString(36)}`
}

export async function createPage(db: DB, userId: string, actorId: string, access: JourneyAccess, body: Record<string, unknown>) {
  const title = str(body.title, 120)
  if (!title) throw new HttpError(400, 'invalid_fields', 'Title is required', { fields: ['title'] })
  const { count } = await db.from('landing_pages').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  if (!underLimit(access.maxLandingPages, count || 0)) throw new HttpError(403, 'plan_limit', 'You have reached your plan’s limit of landing pages', { limit: access.maxLandingPages })
  const lang = LANGS.includes(String(body.language)) ? String(body.language) : 'en'
  const tpl = (PAGE_TEMPLATES as readonly string[]).includes(String(body.template)) ? (body.template as PageTemplate) : 'blank'
  const t = templateBlocks(tpl, lang)
  const kind = body.kind === 'bio' || body.kind === 'landing' ? body.kind : t.kind
  const requested = str(body.slug, 48).toLowerCase()
  if (requested && !(await slugFree(db, requested))) throw new HttpError(409, 'slug_taken', 'This link is already taken')
  const slug = requested || await uniqueSlug(db, title)
  const row = check(await db.from('landing_pages').insert({
    user_id: userId, kind, slug, title, template: tpl === 'blank' ? null : tpl, language: lang, blocks: t.blocks,
    theme: sanitizeTheme({}), seo: sanitizeSeo({}), created_by: actorId,
  }).select('id, slug, kind').single()) as { id: string; slug: string; kind: string }
  return row
}

export async function getPage(db: DB, userId: string, id: string) {
  const p = check(await db.from('landing_pages').select(`${PAGE_COLS}, published_title, published_language, published_blocks, published_theme, published_seo`).eq('id', id).eq('user_id', userId).maybeSingle()) as Record<string, unknown> | null
  if (!p) throw new HttpError(404, 'not_found', 'Page not found')
  return p
}

export async function savePage(db: DB, userId: string, id: string, body: Record<string, unknown>) {
  await getPage(db, userId, id)
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  const errors: string[] = []
  if ('title' in body) { const t = str(body.title, 120); if (!t) errors.push('title'); else patch.title = t }
  if ('slug' in body) {
    const slug = str(body.slug, 48).toLowerCase()
    if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) errors.push('slug')
    else if (!(await slugFree(db, slug, id))) throw new HttpError(409, 'slug_taken', 'This link is already taken')
    else patch.slug = slug
  }
  if ('kind' in body) { if (body.kind === 'bio' || body.kind === 'landing') patch.kind = body.kind; else errors.push('kind') }
  if ('language' in body) { if (LANGS.includes(String(body.language))) patch.language = body.language; else errors.push('language') }
  if ('blocks' in body) { const b = sanitizeBlocks(body.blocks, true); if (!b) errors.push('blocks'); else patch.blocks = b }
  if ('theme' in body) patch.theme = sanitizeTheme(body.theme)
  if ('seo' in body) patch.seo = sanitizeSeo(body.seo, true)
  if (errors.length) throw new HttpError(400, 'invalid_fields', 'Some fields are not valid', { fields: errors })
  check(await db.from('landing_pages').update(patch).eq('id', id).eq('user_id', userId))
  return getPage(db, userId, id)
}

export async function setPublished(db: DB, userId: string, id: string, publish: boolean) {
  const p = await getPage(db, userId, id)
  if (publish) {
    // A link that visitors would not get is said, not left out quietly.
    const seo = p.seo as { image_url?: string } | null
    const bad = (sanitizeBlocks(p.blocks, true) || []).filter(b => Object.keys(linkProblems(b)).length).map(b => b.id)
    if (bad.length || (seo?.image_url && !pageLink(seo.image_url))) throw new HttpError(400, 'invalid_links', 'Some links are not finished', { blocks: bad, ...(bad.length ? {} : { seo: true }) })
  }
  const patch = publish
    ? {
      status: 'published', published_title: p.title, published_kind: p.kind, published_language: p.language,
      published_blocks: sanitizeBlocks(p.blocks), published_theme: p.theme, published_seo: { ...sanitizeSeo(p.seo), title: ownSeoTitle(p.seo as { title?: string }, p.title as string) }, published_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }
    : { status: 'unpublished', updated_at: new Date().toISOString() }
  check(await db.from('landing_pages').update(patch).eq('id', id).eq('user_id', userId))
  return getPage(db, userId, id)
}

export async function pageAnalytics(db: DB, userId: string, id: string, days: number) {
  await getPage(db, userId, id)
  // Whole UTC days up to today, so the chart, the totals and the lists count the same visits.
  const first = Math.floor(Date.now() / 86_400_000) - (days - 1)
  const dayKey = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
  const r = check(await db.rpc('landing_page_report', { p_page: id, p_user: userId, p_since: `${dayKey(first)}T00:00:00Z` })) as {
    days: Array<{ day: string; kind: string; n: number }>; blocks: Array<{ key: string; n: number }>; sources: Array<{ source: string; n: number }>
  }
  const series: Record<string, { views: number; clicks: number; leads: number }> = {}
  for (let i = 0; i < days; i++) series[dayKey(first + i)] = { views: 0, clicks: 0, leads: 0 }
  const totals = { views: 0, clicks: 0, leads: 0 }
  for (const d of r.days) {
    const k = d.kind === 'view' ? 'views' : d.kind === 'click' ? 'clicks' : 'leads'
    if (series[d.day]) series[d.day][k] += d.n
    totals[k] += d.n
  }
  return {
    days, totals, conversion: totals.views ? Math.round((totals.leads / totals.views) * 1000) / 10 : 0,
    series: Object.entries(series).map(([day, v]) => ({ day, ...v })), top_blocks: r.blocks, sources: r.sources,
  }
}

// ── Pick lists for the editor (own catalog, own reviews, booking page, number) ──

export async function pageSources(db: DB, userId: string) {
  const safe = async <T,>(p: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => { try { const r = await p; return r.error ? [] : r.data || [] } catch { return [] } }
  const [products, reviews, instances, booking, pipelines, stages, pages, fields] = await Promise.all([
    safe(db.from('commerce_products').select('id, name, price, currency, image_url').eq('user_id', userId).eq('is_active', true).order('name').limit(300)),
    safe(db.from('review_requests').select('id, name, rating, feedback, feedback_at').eq('user_id', userId).gte('rating', 4).not('feedback', 'is', null).order('feedback_at', { ascending: false }).limit(100)),
    safe(db.from('whatsapp_instances').select('id, display_name, phone_number, status, is_default').eq('user_id', userId).limit(20)),
    safe(db.from('appointment_settings').select('slug, booking_enabled').eq('user_id', userId).limit(1)),
    safe(db.from('crm_pipelines').select('id, name, position').eq('user_id', userId).order('position').limit(50)),
    safe(db.from('crm_stages').select('id, pipeline_id, name, position').eq('user_id', userId).order('position').limit(500)),
    safe(db.from('landing_pages').select('id, blocks').eq('user_id', userId).limit(200)),
    knownFields(db, userId).catch(() => []),
  ])
  // What the forms of the account ask already, so the same question keeps its field and another one gets its own.
  const known: KnownKey[] = [...fields, ...(pages as Array<{ id: string; blocks: unknown }>).flatMap(p => (sanitizeBlocks(p.blocks) || [])
    .flatMap(b => (b.type === 'form' ? (b.fields as FormField[]).map(f => ({ key: f.key, label: f.label, page_id: p.id })) : [])))]
  const b = (booking as Array<Record<string, unknown>>)[0]
  return {
    fields: known, products, reviews: (reviews as Array<Record<string, unknown>>).filter(r => String(r.feedback || '').trim()),
    numbers: (instances as Array<Record<string, unknown>>).filter(i => i.phone_number).map(i => ({ id: i.id, label: i.display_name || i.phone_number, phone: String(i.phone_number).replace(/[^0-9]/g, ''), connected: i.status === 'connected', is_default: i.is_default === true })),
    booking_path: b?.slug && b.booking_enabled !== false ? `/book/${b.slug}` : null,
    pipelines: (pipelines as Array<Record<string, unknown>>).map(p => ({ ...p, stages: (stages as Array<Record<string, unknown>>).filter(s => s.pipeline_id === p.id) })),
  }
}

// ── Public page ──────────────────────────────────────────────────────────────

export interface PublicProduct { id: string; name: string; price: number; currency: string; image_url: string | null; product_url: string | null }
export interface PublicReview { id: string; author: string; rating: number; text: string }
export interface PublicPage {
  id: string; kind: 'landing' | 'bio'; slug: string; title: string; language: string
  theme: ReturnType<typeof sanitizeTheme>; seo: ReturnType<typeof sanitizeSeo>; blocks: Block[]
  products: Record<string, PublicProduct>; reviews: Record<string, PublicReview>
  booking_path: string | null; wa_number: string | null
}

/** "Sara Ahmed" → "Sara A." (no full names on public pages). */
export function shortName(name: unknown): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return ''
  return parts.length === 1 ? parts[0].slice(0, 30) : `${parts[0].slice(0, 30)} ${parts[parts.length - 1][0]}.`
}

type LiveRow = { kind: string; title: string; language?: string | null; published_kind?: string | null; published_title?: string | null; published_language?: string | null }
/** Kind, name and language visitors see (the published copy; pages published before migration 436 have none). */
const liveOf = (p: LiveRow) => ({ kind: (p.published_kind || p.kind) as 'landing' | 'bio', title: p.published_title || p.title, language: p.published_language || p.language || 'en' })

/** The published page with this link, or null (not found, unpublished, plan without landing pages). Its `kind` says whether it lives under /p or /bio. */
export async function loadPublicPage(slug: string): Promise<PublicPage | null> {
  if (!SLUG_RE.test(slug)) return null
  const db = supabaseAdmin()
  const { data: p, error } = await db.from('landing_pages').select('id, user_id, kind, slug, title, language, status, published_kind, published_title, published_language, published_blocks, published_theme, published_seo').eq('slug', slug).maybeSingle()
  if (error) { if (isMissingDbObject(error)) return null; throw new Error(error.message) }
  if (!p || p.status !== 'published' || !p.published_blocks) return null
  const access = await journeyAccess(p.user_id as string).catch(() => null)
  if (!access?.landing) return null
  const blocks = sanitizeBlocks(p.published_blocks) || []
  const productIds = blocks.flatMap(b => (b.type === 'products' ? (b.product_ids as string[]) : []))
  const reviewIds = blocks.flatMap(b => (b.type === 'testimonials' ? (b.review_ids as string[]) : []))
  const products: Record<string, PublicProduct> = {}
  if (productIds.length) {
    const { data } = await db.from('commerce_products').select('id, name, price, currency, image_url, product_url').eq('user_id', p.user_id).eq('is_active', true).in('id', productIds)
    for (const x of data || []) products[x.id as string] = { id: x.id as string, name: x.name as string, price: Number(x.price) || 0, currency: x.currency as string, image_url: (x.image_url as string) || null, product_url: (x.product_url as string) || null }
  }
  const reviews: Record<string, PublicReview> = {}
  if (reviewIds.length) {
    // Only the account's own rated reviews with a comment (never typed-in testimonials).
    const { data } = await db.from('review_requests').select('id, name, rating, feedback').eq('user_id', p.user_id).gte('rating', 4).not('feedback', 'is', null).in('id', reviewIds)
    for (const x of data || []) if (String(x.feedback || '').trim()) reviews[x.id as string] = { id: x.id as string, author: shortName(x.name), rating: Number(x.rating), text: String(x.feedback).slice(0, 600) }
  }
  let booking_path: string | null = null
  if (blocks.some(b => b.type === 'booking' || (b.type === 'hero' && b.cta_target === 'booking'))) {
    const { data } = await db.from('appointment_settings').select('slug, booking_enabled').eq('user_id', p.user_id).maybeSingle()
    if (data?.slug && data.booking_enabled !== false) booking_path = `/book/${data.slug}`
  }
  const { data: inst } = await db.from('whatsapp_instances').select('phone_number, is_default, status, created_at').eq('user_id', p.user_id).order('created_at', { ascending: true }).limit(10)
  const def = (inst || []).find(i => i.is_default && i.status === 'connected') || (inst || []).find(i => i.status === 'connected') || (inst || [])[0]
  return {
    id: p.id as string, slug: p.slug as string, ...liveOf(p as LiveRow),
    theme: sanitizeTheme(p.published_theme), seo: sanitizeSeo(p.published_seo), blocks, products, reviews, booking_path,
    wa_number: def?.phone_number ? String(def.phone_number).replace(/[^0-9]/g, '') : null,
  }
}

const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|curl|wget|python|headless/i

export function visitorHash(ip: string, ua: string): string {
  const day = new Date().toISOString().slice(0, 10)
  return createHash('sha256').update(`${ip}|${ua}|${day}|${process.env.JWT_SECRET || 'wabek'}`).digest('hex').slice(0, 32)
}

export async function recordPageEvent(p: { slug: string; event: 'view' | 'click'; blockId?: string; target?: string; ip: string; ua: string; referrer?: string; utm?: Record<string, string> }): Promise<boolean> {
  if (BOT_UA.test(p.ua || '')) return false
  const db = supabaseAdmin()
  const { data: page } = await db.from('landing_pages').select('id, user_id, status').eq('slug', p.slug).maybeSingle()
  if (!page || page.status !== 'published') return false
  const visitor = visitorHash(p.ip, p.ua)
  if (p.event === 'view') {
    const { count } = await db.from('landing_page_events').select('id', { count: 'exact', head: true })
      .eq('page_id', page.id).eq('visitor', visitor).eq('kind', 'view').gte('created_at', new Date(Date.now() - 30 * 60_000).toISOString())
    if (count) return false
  }
  await db.from('landing_page_events').insert({
    page_id: page.id, user_id: page.user_id, kind: p.event, block_id: p.blockId?.slice(0, 40) || null, target: p.target?.slice(0, 60) || null,
    visitor, referrer: p.referrer?.slice(0, 500) || null, utm: p.utm && Object.keys(p.utm).length ? p.utm : null,
  })
  await db.rpc('landing_page_bump', { p_page: page.id, p_field: p.event === 'view' ? 'views' : 'clicks' })
  return true
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

const isPhone = (f: FormField) => f.type === 'tel' || f.key === 'phone'

/** Validate a form submission against the block's fields. `localCc` = country code of numbers typed without one. */
export function validateLead(fields: FormField[], values: Record<string, unknown>, localCc?: string): { ok: true; values: Record<string, string> } | { ok: false; fields: string[] } {
  const out: Record<string, string> = {}
  const bad: string[] = []
  for (const f of fields) {
    let v = typeof values[f.key] === 'string' ? (values[f.key] as string).trim().slice(0, f.type === 'textarea' ? 2000 : 200) : ''
    if (!v) { if (f.required) bad.push(f.key); continue }
    if (isPhone(f)) {
      if (phoneProblem(v, localCc)) { bad.push(f.key); continue }
      v = normalizePhone(v, localCc)
    }
    if (f.type === 'email' && !EMAIL_RE.test(v)) { bad.push(f.key); continue }
    if (f.type === 'select' && f.options?.length && !f.options.includes(v)) { bad.push(f.key); continue }
    out[f.key] = v
  }
  return bad.length ? { ok: false, fields: bad } : { ok: true, values: out }
}

/** Country code for numbers typed without one: the form's own, else the account's. */
const localCountryCode = async (db: DB, userId: string, block: Block): Promise<string> =>
  (block.country_code ? String(block.country_code) : accountCountryCode(db, userId))

/**
 * A lead from a form block: contact (created or updated, source "form" with the
 * page as detail), optional deal, the page's lead counter, and the
 * "form submitted" journey trigger.
 */
export async function submitLead(p: { slug: string; blockId: string; values: Record<string, unknown>; ip: string; ua: string; referrer?: string; utm?: Record<string, string> }) {
  const db = supabaseAdmin()
  const { data: page } = await db.from('landing_pages').select('id, user_id, kind, status, slug, title, published_title, published_blocks').eq('slug', p.slug).maybeSingle()
  if (!page || page.status !== 'published') throw new HttpError(404, 'not_found', 'Page not found')
  const access = await journeyAccess(page.user_id as string)
  if (!access.landing) throw new HttpError(404, 'not_found', 'Page not found')
  const block = (sanitizeBlocks(page.published_blocks) || []).find(b => b.id === p.blockId && b.type === 'form')
  if (!block) throw new HttpError(400, 'invalid_fields', 'Unknown form')
  const v = validateLead(block.fields as FormField[], p.values, await localCountryCode(db, page.user_id as string, block))
  if (!v.ok) throw new HttpError(400, 'invalid_fields', 'Please check the highlighted fields', { fields: v.fields })
  const userId = page.user_id as string
  const utm = p.utm && Object.keys(p.utm).length ? p.utm : null
  const done = await saveLead(db, userId, page as LeadPage, block, v.values, utm)
  const { data: event } = await db.from('landing_page_events').insert({
    page_id: page.id, user_id: userId, kind: 'lead', block_id: block.id, visitor: visitorHash(p.ip, p.ua),
    referrer: p.referrer?.slice(0, 500) || null, utm, contact_id: done?.contactId || null, deal_id: done?.dealId || null,
  }).select('id').single()
  await db.rpc('landing_page_bump', { p_page: page.id, p_field: 'leads' })
  if (!done) {
    // No room for another contact: the answers wait for the owner, the visitor is thanked.
    check(await db.from('landing_page_waiting_leads').upsert({
      user_id: userId, page_id: page.id, event_id: event?.id || null, phone: v.values.phone, data: v.values, block, utm, taken_at: null, created_at: new Date().toISOString(),
    }, { onConflict: 'page_id,phone' }))
    await noticeWaiting(userId, page.id as string).catch(e => console.error('[landing] notice failed:', (e as Error)?.message))
  } else await startJourneys(userId, page as LeadPage, v.values, done.contactId)
  return { contactId: done?.contactId || null, dealId: done?.dealId || null, message: String(block.success_message || '') }
}

type LeadPage = LiveRow & { id: string; slug: string }

const startJourneys = (userId: string, page: LeadPage, { phone: _p, name: _n, email: _e, ...rest }: Record<string, string>, contactId: string) =>
  fireJourneyEvent(userId, { type: 'form_submitted', data: { page_id: page.id, page: page.slug, ...rest } }, { contactId })

/** The contact (and deal) of one set of answers. Null: the plan has no room for another contact. */
async function saveLead(db: DB, userId: string, page: LeadPage, block: Block, values: Record<string, string>, utm: Record<string, string> | null): Promise<{ contactId: string; dealId: string | null } | null> {
  const { phone, name, email: _email, ...rest } = values
  const fields = (block.fields as FormField[]) || []
  // An e-mail question counts as the contact's address whatever its field is called.
  const mail = fields.filter(f => f.type === 'email' || f.key === 'email').map(f => values[f.key]).find(x => x && EMAIL_RE.test(x))
  const contactId = await upsertContactFromCustomer(db, userId, { phone, name, email: mail, tags: block.tag ? [String(block.tag)] : [] }, {
    checkLimit: async () => (await checkPlanLimit(userId, 'contacts')).allowed,
  })
  if (!contactId) return null
  const labelOf = (key: string) => fields.find(f => f.key === key)?.label || key
  if (Object.keys(rest).length) {
    const { data: c } = await db.from('contacts').select('variables').eq('id', contactId).eq('user_id', userId).maybeSingle()
    const variables = { ...((c?.variables as Record<string, unknown>) || {}), ...rest }
    await db.from('contacts').update({ variables, updated_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', userId)
    // "field_1" says nothing on the contact: the question becomes the field's name.
    const unnamed = Object.keys(rest).filter(k => slugKey(labelOf(k), '') !== k || !isLatinName(labelOf(k)))
    if (unnamed.length) await nameFields(db, userId, Object.fromEntries(unnamed.map(k => [k, labelOf(k)])))
  }
  await recordContactSource(db, userId, [contactId], 'form', { form: liveOf(page).title, landing_page_id: page.id, slug: page.slug, ...(utm ? { utm } : {}) })
  let dealId: string | null = null
  if (block.create_deal === true) {
    try {
      const deal = await createDeal(userId, null, {
        title: name || phone, contact_id: contactId, source: 'website',
        ...(block.pipeline_id ? { pipeline_id: block.pipeline_id } : {}), ...(block.stage_id ? { stage_id: block.stage_id } : {}),
        notes: Object.entries(rest).map(([k, val]) => `${labelOf(k)}: ${val}`).join('\n').slice(0, 2000) || undefined,
      })
      dealId = deal.id
    } catch (e) {
      console.error('[landing] deal from lead failed:', (e as Error)?.message)
    }
  }
  return { contactId, dealId }
}

// ── Leads that wait for room in the plan ─────────────────────────────────────

/** One notice a day per page. */
async function noticeWaiting(userId: string, pageId: string) {
  if (!(await hitRateLimit(`landing-waiting:${pageId}`, 1, 86_400))) return
  await insertCodedNotification({
    userId, type: 'warning', code: 'landing_leads_waiting', params: {}, link: `/dashboard/landing-pages/${pageId}?tab=analytics`,
    title: 'New leads are waiting', body: 'Your plan has no room for more contacts. The people who filled in your landing page are kept: make room or upgrade, then add them to your contacts.',
  })
}

export interface WaitingLead { id: string; phone: string; name: string | null; answers: Array<{ label: string; value: string }>; created_at: string }

export async function waitingLeads(db: DB, userId: string, pageId: string): Promise<{ leads: WaitingLead[]; total: number }> {
  const { data, count, error } = await db.from('landing_page_waiting_leads').select('id, phone, data, block, created_at', { count: 'exact' })
    .eq('user_id', userId).eq('page_id', pageId).order('created_at', { ascending: false }).limit(100)
  if (error) { if (isMissingDbObject(error)) return { leads: [], total: 0 }; throw new Error(error.message) }
  return {
    total: count ?? (data || []).length,
    leads: (data || []).map(r => {
      const values = (r.data || {}) as Record<string, string>
      const fields = ((r.block as Block | null)?.fields as FormField[]) || []
      return {
        id: r.id as string, phone: r.phone as string, name: values.name || null, created_at: r.created_at as string,
        answers: Object.entries(values).filter(([k]) => k !== 'phone' && k !== 'name').map(([k, value]) => ({ label: fields.find(f => f.key === k)?.label || k, value })),
      }
    }),
  }
}

/** Turns waiting leads into contacts, oldest first, as far as the plan has room and `budgetMs` allows. */
export async function addWaitingLeads(db: DB, userId: string, pageId: string, budgetMs = 15_000): Promise<{ added: number; left: number; full: boolean }> {
  const page = await getPage(db, userId, pageId) as unknown as LeadPage
  const until = Date.now() + budgetMs
  let added = 0, full = false
  while (Date.now() < until && !full) {
    const free = `taken_at.is.null,taken_at.lt.${new Date(Date.now() - 300_000).toISOString()}`
    const next = check(await db.from('landing_page_waiting_leads').select('id, event_id, data, block, utm').eq('user_id', userId).eq('page_id', pageId).or(free)
      .order('created_at', { ascending: true }).limit(1).maybeSingle())
    if (!next) break
    // Taken by one request only.
    const mine = check(await db.from('landing_page_waiting_leads').update({ taken_at: new Date().toISOString() }).eq('id', next.id).or(free).select('id').maybeSingle())
    if (!mine) continue
    const values = next.data as Record<string, string>
    const done = await saveLead(db, userId, page, next.block as Block, values, next.utm as Record<string, string> | null)
    if (!done) {
      full = true
      check(await db.from('landing_page_waiting_leads').update({ taken_at: null }).eq('id', next.id))
      break
    }
    if (next.event_id) await db.from('landing_page_events').update({ contact_id: done.contactId, deal_id: done.dealId }).eq('id', next.event_id)
    check(await db.from('landing_page_waiting_leads').delete().eq('id', next.id).eq('user_id', userId))
    await startJourneys(userId, page, values, done.contactId)
    added++
  }
  const { count } = await db.from('landing_page_waiting_leads').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('page_id', pageId)
  return { added, left: count || 0, full }
}

export async function deleteWaitingLead(db: DB, userId: string, pageId: string, id: string) {
  check(await db.from('landing_page_waiting_leads').delete().eq('id', id).eq('user_id', userId).eq('page_id', pageId))
}
