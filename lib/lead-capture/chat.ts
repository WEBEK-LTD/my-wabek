// Website chat widget (#111) — answers from the account's knowledge base.
//
// No LLM: the question is ranked against the account's published articles
// (only those marked "use for AI" or public) with the support desk's own
// retrieval (rankArticles + strongHit). A clear match is answered with the
// article text and its public link; weaker matches are offered as links.
import { getUserPlan } from '@/lib/middleware'
import { getHelpdeskSettings, planAllows } from '@/lib/crm-support/server'
import { loadPublishedArticles, publicArticleUrl, type KbArticleDoc } from '@/lib/crm-support/kb'
import { readableText, rankArticles } from '@/lib/crm-support/kb-search'
import { KB_CONTEXT_MIN_SCORE, strongHit } from '@/lib/crm-support/kb-answer'
import type { HelpdeskSettings } from '@/lib/crm-support/server'

interface WidgetKb { docs: KbArticleDoc[]; settings: HelpdeskSettings | null; exp: number }
const TTL_MS = 60_000
const cache = new Map<string, WidgetKb>()

async function widgetKb(ownerId: string): Promise<WidgetKb> {
  const now = Date.now()
  const hit = cache.get(ownerId)
  if (hit && hit.exp > now) return hit
  const empty: WidgetKb = { docs: [], settings: null, exp: now + TTL_MS }
  try {
    const plan = await getUserPlan(ownerId)
    if (!planAllows(plan, 'allow_knowledge_base')) { cache.set(ownerId, empty); return empty }
    const [{ docs, error }, settings] = await Promise.all([
      loadPublishedArticles(ownerId, { aiOnly: false }),
      getHelpdeskSettings(ownerId).catch(() => null),
    ])
    const out: WidgetKb = { docs: error ? [] : docs.filter(d => d.use_for_ai || d.is_public), settings, exp: now + TTL_MS }
    cache.set(ownerId, out)
    if (cache.size > 2000) cache.forEach((v, k) => { if (v.exp <= now) cache.delete(k) })
    return out
  } catch (e) {
    console.error('[lead-capture] kb load failed:', (e as Error)?.message)
    return empty
  }
}

export interface WidgetAnswer {
  answer: { article_id: string; title: string; text: string; url: string | null } | null
  related: { title: string; url: string | null }[]
}

/** Knowledge-base answer for a widget question (empty when KB is off / nothing matches). */
export async function widgetAnswer(ownerId: string, question: string, lang?: string | null): Promise<WidgetAnswer> {
  const kb = await widgetKb(ownerId)
  if (!kb.docs.length || !question.trim()) return { answer: null, related: [] }
  const hits = rankArticles(kb.docs, question, { limit: 4, minScore: KB_CONTEXT_MIN_SCORE, language: lang || null })
  const urlOf = (d: KbArticleDoc) => publicArticleUrl(kb.settings, d)
  const top = strongHit(question, hits)
  if (top) {
    const body = readableText(top.doc.body)
    const text = body.length > 600 ? `${body.slice(0, 600).replace(/\s+\S*$/, '')} …` : body
    return {
      answer: { article_id: top.doc.id, title: top.doc.title, text, url: urlOf(top.doc) },
      related: hits.filter(h => h.doc.id !== top.doc.id && urlOf(h.doc)).slice(0, 2).map(h => ({ title: h.doc.title, url: urlOf(h.doc) })),
    }
  }
  // Only articles the visitor can open are offered as links.
  return { answer: null, related: hits.filter(h => urlOf(h.doc)).slice(0, 3).map(h => ({ title: h.doc.title, url: urlOf(h.doc) })) }
}
