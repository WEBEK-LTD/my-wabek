// Knowledge base — server side: loading an account's articles, retrieval for
// the AI auto-reply / chatbot fallback / inbox suggestions, public URLs.
import { supabaseAdmin } from '../supabase'
import { getUserPlan } from '../middleware'
import { isMissingDbObject } from '../db-compat'
import { DEFAULT_SETTINGS, appBaseUrl, getHelpdeskSettings, planAllows, type HelpdeskSettings } from './server'
import { kbPromptContext, rankArticles, renderCitations, type KbDoc, type KbHit } from './kb-search'
import { KB_CONTEXT_MIN_SCORE, directAnswerText, strongHit } from './kb-answer'

export interface KbArticleDoc extends KbDoc {
  slug: string
  is_public: boolean
  use_for_ai: boolean
  language: string
}

interface KbAccount {
  enabled: boolean            // plan allows it and the account turned AI answers on
  settings: HelpdeskSettings
  docs: KbArticleDoc[]        // published + use_for_ai
  exp: number
}

const TTL_MS = 60_000
const cache = new Map<string, KbAccount>()

/** Drop the cached articles of an account (after an edit). */
export function forgetKb(ownerId: string) {
  cache.delete(ownerId)
}

/** Published articles of an account (`aiOnly`: only those the bots may use). Uncached. */
export async function loadPublishedArticles(ownerId: string, opts: { aiOnly: boolean }): Promise<{ docs: KbArticleDoc[]; error: { message: string; code?: string } | null }> {
  let q = supabaseAdmin().from('kb_articles')
    .select('id, title, slug, body, tags, language, is_public, use_for_ai, kb_categories(name)')
    .eq('user_id', ownerId).eq('status', 'published')
  if (opts.aiOnly) q = q.eq('use_for_ai', true)
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(500)
  if (error) return { docs: [], error }
  const docs = (data || []).map((r: Record<string, any>) => ({
    id: r.id, title: r.title, slug: r.slug, body: r.body || '', tags: r.tags || [], language: r.language,
    is_public: !!r.is_public, use_for_ai: !!r.use_for_ai, category_name: r.kb_categories?.name || null,
  }))
  return { docs, error: null }
}

/** Published articles the bots may use, the settings and whether KB answers are on. Never throws. */
export async function loadKbAccount(ownerId: string): Promise<KbAccount> {
  const now = Date.now()
  const hit = cache.get(ownerId)
  if (hit && hit.exp > now) return hit
  const empty: KbAccount = { enabled: false, settings: await getHelpdeskSettings(ownerId).catch(() => ({ ...DEFAULT_SETTINGS })), docs: [], exp: now + TTL_MS }
  try {
    const plan = await getUserPlan(ownerId)
    if (!planAllows(plan, 'allow_knowledge_base')) { cache.set(ownerId, empty); return empty }
    const settings = empty.settings
    const { docs, error } = await loadPublishedArticles(ownerId, { aiOnly: true })
    if (error) {
      if (!isMissingDbObject(error)) console.error('[kb] load failed:', error.message)
      cache.set(ownerId, empty)
      return empty
    }
    const acc: KbAccount = { enabled: !!settings?.kb_ai_enabled, settings, docs, exp: now + TTL_MS }
    cache.set(ownerId, acc)
    if (cache.size > 2000) cache.forEach((v, k) => { if (v.exp <= now) cache.delete(k) })
    return acc
  } catch (e) {
    console.error('[kb] load error:', e)
    return empty
  }
}

/** Public URL of an article (null when the help page is off or the article is internal). */
export function publicArticleUrl(settings: HelpdeskSettings | null | undefined, doc: { slug?: string | null; is_public?: boolean }): string | null {
  if (!settings?.kb_public_enabled || !settings.kb_public_slug || !doc.slug || doc.is_public === false) return null
  return `${appBaseUrl()}/help/${encodeURIComponent(settings.kb_public_slug)}/${encodeURIComponent(doc.slug)}`
}

export interface KbRetrieval {
  hits: KbHit<KbArticleDoc>[]
  /** Block to append to an AI system prompt ('' when nothing relevant). */
  context: string
  urlOf: (d: KbArticleDoc) => string | null
}

/** Articles relevant to a customer message, for the AI auto-reply (null = KB off). */
export async function kbForMessage(ownerId: string, message: string, opts: { limit?: number } = {}): Promise<KbRetrieval | null> {
  const acc = await loadKbAccount(ownerId)
  if (!acc.enabled || !acc.docs.length || !message?.trim()) return null
  const hits = rankArticles(acc.docs, message, { limit: opts.limit ?? 3, minScore: KB_CONTEXT_MIN_SCORE })
  const urlOf = (d: KbArticleDoc) => publicArticleUrl(acc.settings, d)
  return { hits, context: kbPromptContext(hits, { publicUrl: d => urlOf(d as KbArticleDoc) }), urlOf }
}

/** Final WhatsApp text of an AI reply: [KBn] markers become titles/links; cited articles counted (not in a test). */
export function finishKbAnswer(answer: string, kb: KbRetrieval | null, opts: { count?: boolean } = {}): string {
  if (!kb || !kb.hits.length) return answer.replace(/\s*\[KB\d{1,2}\]/g, '').trim()
  const cited = Array.from((answer || '').matchAll(/\[KB(\d{1,2})\]/g)).map(m => kb.hits[Number(m[1]) - 1]?.doc.id).filter(Boolean) as string[]
  if (cited.length && opts.count !== false) void bumpArticles(Array.from(new Set(cited)), 'ai_uses')
  return renderCitations(answer, kb.hits, kb.urlOf)
}

/** A complete answer from one article, sent without AI (chatbot / no-AI fallback). */
export async function kbDirectAnswer(ownerId: string, message: string): Promise<{ text: string; articleId: string } | null> {
  const acc = await loadKbAccount(ownerId)
  if (!acc.enabled || !acc.docs.length || !message?.trim()) return null
  const hits = rankArticles(acc.docs, message, { limit: 3 })
  const top = strongHit(message, hits)
  if (!top) return null
  return { text: directAnswerText(top, publicArticleUrl(acc.settings, top.doc)), articleId: top.doc.id }
}

export async function bumpArticles(ids: string[], field: 'views' | 'ai_uses'): Promise<void> {
  if (!ids.length) return
  try {
    const { error } = await supabaseAdmin().rpc('kb_article_bump', { p_ids: ids, p_field: field })
    if (error && !isMissingDbObject(error)) console.error('[kb] bump failed:', error.message)
  } catch { /* counters are best-effort */ }
}
