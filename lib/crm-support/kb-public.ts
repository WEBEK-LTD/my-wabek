// Public help page data (server only). Exposes ONLY published, public
// articles of accounts that turned the help page on and whose plan includes
// the knowledge base — never the owner's id, email or other account data.
import { supabaseAdmin } from '../supabase'
import { getUserPlan } from '../middleware'
import { planAllows } from './server'
import { readableLine, rankArticles } from './kb-search'
import { KB_LANGUAGES, parsePublicSlug } from './kb-api'

export interface HelpArticleSummary { slug: string; title: string; excerpt: string; language: string; category: string | null; updated_at: string }
export interface HelpArticleFull extends HelpArticleSummary { id: string; body: string }
export interface HelpCenter { slug: string; title: string | null; lang: HelpLang; articles: HelpArticleSummary[]; categories: string[] }

export type HelpLang = (typeof KB_LANGUAGES)[number]
export const helpLang = (v: unknown): HelpLang | null => ((KB_LANGUAGES as readonly unknown[]).includes(v) ? v as HelpLang : null)

/** The page around the articles speaks their language; without articles, the business's own. */
export function centerLang(articles: { language: string }[], ownerLang: unknown): HelpLang {
  const count = new Map<HelpLang, number>()
  for (const a of articles) { const l = helpLang(a.language); if (l) count.set(l, (count.get(l) || 0) + 1) }
  const own = helpLang(ownerLang)
  let best = own
  for (const [l, n] of Array.from(count)) if (n > (best ? count.get(best) || 0 : 0)) best = l
  return best || 'en'
}

interface Loaded { ownerId: string; center: HelpCenter; full: HelpArticleFull[] }

async function load(slugRaw: unknown): Promise<Loaded | null> {
  const slug = parsePublicSlug(slugRaw)
  if (!slug) return null
  const db = supabaseAdmin()
  const { data: s, error } = await db.from('helpdesk_settings')
    .select('user_id, kb_public_enabled, kb_public_slug, kb_public_title')
    .ilike('kb_public_slug', slug).eq('kb_public_enabled', true).maybeSingle()
  if (error || !s) return null
  if (!planAllows(await getUserPlan(s.user_id), 'allow_knowledge_base')) return null
  const { data: rows } = await db.from('kb_articles')
    .select('id, slug, title, body, language, updated_at, kb_categories(name, sort_order)')
    .eq('user_id', s.user_id).eq('status', 'published').eq('is_public', true)
    .order('updated_at', { ascending: false }).limit(500)
  const full: HelpArticleFull[] = (rows || []).map((r: Record<string, any>) => ({
    id: r.id, slug: r.slug, title: r.title, body: r.body || '', language: r.language,
    category: r.kb_categories?.name || null, updated_at: r.updated_at,
    excerpt: readableLine(r.body || '').slice(0, 200),
  }))
  const catOrder = new Map<string, number>()
  for (const r of rows || []) { const c = (r as Record<string, any>).kb_categories; if (c?.name && !catOrder.has(c.name)) catOrder.set(c.name, c.sort_order ?? 0) }
  const categories = Array.from(catOrder.entries()).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([n]) => n)
  const articles = full.map(({ id: _id, body: _body, ...rest }) => rest)
  const { data: owner } = await db.from('users').select('language').eq('id', s.user_id).maybeSingle()
  return { ownerId: s.user_id, center: { slug: String(s.kb_public_slug), title: s.kb_public_title || null, lang: centerLang(full, owner?.language), articles, categories }, full }
}

/** The help center (index page), optionally with search results for `q`. */
export async function loadHelpCenter(slug: unknown, q?: string | null): Promise<{ center: HelpCenter; results: HelpArticleSummary[] | null } | null> {
  const l = await load(slug)
  if (!l) return null
  const query = (q || '').trim().slice(0, 200)
  if (!query) return { center: l.center, results: null }
  const hits = rankArticles(l.full, query, { limit: 20 })
  return {
    center: l.center,
    results: hits.map(h => ({ slug: h.doc.slug, title: h.doc.title, excerpt: h.snippet, language: h.doc.language, category: h.doc.category, updated_at: h.doc.updated_at })),
  }
}

/** One article + the others of its category (for "other articles"). */
export async function loadHelpArticle(slug: unknown, articleSlug: unknown): Promise<{ center: HelpCenter; article: HelpArticleFull; related: HelpArticleSummary[] } | null> {
  const l = await load(slug)
  if (!l || typeof articleSlug !== 'string') return null
  const article = l.full.find(a => a.slug === articleSlug)
  if (!article) return null
  const related = l.center.articles.filter(a => a.slug !== article.slug && (a.category === article.category)).slice(0, 6)
  return { center: l.center, article, related }
}
