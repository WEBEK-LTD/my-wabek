// Landing pages & link-in-bio (#115) — server side: CRUD, publish, analytics,
// the public page data and lead capture. Scoped to the account owner.
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { checkPlanLimit } from '@/lib/middleware'
import { upsertContactFromCustomer } from '@/lib/integrations/server'
import { normalizePhone, phoneProblem } from '@/lib/integrations/util'
import { loadSettings } from '@/lib/crm-qw/server'
import { countryOfPhone } from '@/lib/number-health/countries'
import { recordContactSource } from '@/lib/crm/source'
import { createDeal } from '@/lib/crm/deals'
import { journeyAccess, underLimit, type JourneyAccess } from './plan'
import { HttpError, check, str, type DB } from './server'
import { fireJourneyEvent } from './runtime'
import {
  PAGE_TEMPLATES, RESERVED_SLUGS, SLUG_RE, sanitizeBlocks, sanitizeSeo, sanitizeTheme, slugify, templateBlocks, type Block, type FormField, type PageTemplate,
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
    theme: sanitizeTheme({}), seo: sanitizeSeo({ title }), created_by: actorId,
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
  if ('blocks' in body) { const b = sanitizeBlocks(body.blocks); if (!b) errors.push('blocks'); else patch.blocks = b }
  if ('theme' in body) patch.theme = sanitizeTheme(body.theme)
  if ('seo' in body) patch.seo = sanitizeSeo(body.seo)
  if (errors.length) throw new HttpError(400, 'invalid_fields', 'Some fields are not valid', { fields: errors })
  check(await db.from('landing_pages').update(patch).eq('id', id).eq('user_id', userId))
  return getPage(db, userId, id)
}

export async function setPublished(db: DB, userId: string, id: string, publish: boolean) {
  const p = await getPage(db, userId, id)
  const patch = publish
    ? {
      status: 'published', published_title: p.title, published_kind: p.kind, published_language: p.language,
      published_blocks: p.blocks, published_theme: p.theme, published_seo: p.seo, published_at: new Date().toISOString(), updated_at: new Date().toISOString(),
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
  const [products, reviews, instances, booking, pipelines, stages] = await Promise.all([
    safe(db.from('commerce_products').select('id, name, price, currency, image_url').eq('user_id', userId).eq('is_active', true).order('name').limit(300)),
    safe(db.from('review_requests').select('id, name, rating, feedback, feedback_at').eq('user_id', userId).gte('rating', 4).not('feedback', 'is', null).order('feedback_at', { ascending: false }).limit(100)),
    safe(db.from('whatsapp_instances').select('id, display_name, phone_number, status, is_default').eq('user_id', userId).limit(20)),
    safe(db.from('appointment_settings').select('slug, booking_enabled').eq('user_id', userId).limit(1)),
    safe(db.from('crm_pipelines').select('id, name, position').eq('user_id', userId).order('position').limit(50)),
    safe(db.from('crm_stages').select('id, pipeline_id, name, position').eq('user_id', userId).order('position').limit(500)),
  ])
  const b = (booking as Array<Record<string, unknown>>)[0]
  return {
    products, reviews: (reviews as Array<Record<string, unknown>>).filter(r => String(r.feedback || '').trim()),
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

/** Country code for numbers typed without one: the form's own, the account's default for orders, the country of its WhatsApp number. */
async function localCountryCode(db: DB, userId: string, block: Block): Promise<string> {
  if (block.country_code) return String(block.country_code)
  const cod = (await loadSettings(db, userId).catch(() => null))?.cod.default_country_code
  if (cod) return cod
  const { data } = await db.from('whatsapp_instances').select('phone_number, is_default, status').eq('user_id', userId).not('phone_number', 'is', null).order('created_at', { ascending: true }).limit(20)
  const own = (data || []).find(i => i.is_default) || (data || []).find(i => i.status === 'connected') || (data || [])[0]
  return countryOfPhone(own?.phone_number)?.code || ''
}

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
  const { phone, name, email, ...rest } = v.values
  const contactId = await upsertContactFromCustomer(db, userId, { phone, name, email, tags: block.tag ? [String(block.tag)] : [] }, {
    checkLimit: async () => (await checkPlanLimit(userId, 'contacts')).allowed,
  })
  if (!contactId) throw new HttpError(409, 'contact_limit', 'This form cannot take new entries right now')
  if (Object.keys(rest).length) {
    const { data: c } = await db.from('contacts').select('variables').eq('id', contactId).eq('user_id', userId).maybeSingle()
    const variables = { ...((c?.variables as Record<string, unknown>) || {}), ...rest }
    await db.from('contacts').update({ variables, updated_at: new Date().toISOString() }).eq('id', contactId).eq('user_id', userId)
  }
  await recordContactSource(db, userId, [contactId], 'form', { form: liveOf(page as LiveRow).title, landing_page_id: page.id, slug: page.slug, ...(p.utm && Object.keys(p.utm).length ? { utm: p.utm } : {}) })
  let dealId: string | null = null
  if (block.create_deal === true) {
    try {
      const deal = await createDeal(userId, null, {
        title: name || phone, contact_id: contactId, source: 'website',
        ...(block.pipeline_id ? { pipeline_id: block.pipeline_id } : {}), ...(block.stage_id ? { stage_id: block.stage_id } : {}),
        notes: Object.entries(rest).map(([k, val]) => `${k}: ${val}`).join('\n').slice(0, 2000) || undefined,
      })
      dealId = deal.id
    } catch (e) {
      console.error('[landing] deal from lead failed:', (e as Error)?.message)
    }
  }
  await db.from('landing_page_events').insert({
    page_id: page.id, user_id: userId, kind: 'lead', block_id: block.id, visitor: visitorHash(p.ip, p.ua),
    referrer: p.referrer?.slice(0, 500) || null, utm: p.utm && Object.keys(p.utm).length ? p.utm : null, contact_id: contactId, deal_id: dealId,
  })
  await db.rpc('landing_page_bump', { p_page: page.id, p_field: 'leads' })
  await fireJourneyEvent(userId, { type: 'form_submitted', data: { page_id: page.id, page: page.slug, ...rest } }, { contactId })
  return { contactId, dealId, message: String(block.success_message || '') }
}
