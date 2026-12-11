import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { PRODUCT_BRIEF, aiComplete as complete, parseAiJson as parseJson } from '@/lib/seo/ai'
import { isSeoLang, type SeoLang } from '@/lib/seo/config'
import { issueText, type AuditIssue } from '@/lib/seo/audit'
import { loadSeoConfig } from '@/lib/seo/server'

/**
 * POST /api/admin/seo-ai — AI SEO assistant (admin only).
 * Prompts are built here (the browser only sends the inputs) and answered
 * with the AI provider configured in /admin/ai-settings (or DEEPSEEK_API_KEY);
 * ANTHROPIC_API_KEY is used when no provider is configured.
 *
 * actions: meta | content | schema | audit | keywords
 */

const LANG_NAME: Record<SeoLang, string> = { ar: 'Arabic', en: 'English', fr: 'French', tr: 'Turkish' }
const SCHEMA_TYPES = ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage', 'Article', 'BreadcrumbList', 'Product', 'HowTo', 'LocalBusiness', 'WebPage']
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const b = req.body || {}
  const lang: SeoLang = isSeoLang(b.lang) ? b.lang : 'en'
  const out = LANG_NAME[lang]
  const config = await loadSeoConfig()
  const site = config.siteName
  const domain = config.siteUrl.replace(/^https?:\/\//, '')
  const system = `You are a senior technical SEO consultant for ${site} (${domain}), ${PRODUCT_BRIEF}. Describe only these real features; never invent numbers, ratings, reviews or customer names. Answer precisely and only in the requested format.`

  try {
    switch (b.action) {
      case 'meta': {
        const content = str(b.content, 4000)
        if (!content) return res.status(400).json({ error: 'content is required' })
        const raw = await complete(system, `Write SEO metadata in ${out} for this page.
Page: ${str(b.path, 200) || '(not specified)'}
Content / description:
${content}

Rules: the title is used as is (no template is applied): 30–60 characters in total, compelling, the main keyword first, ending with " | ${site}"; meta description 140–160 characters with a call to action; 5–7 focus keywords in ${out}. Describe only real features, no numbers or claims you cannot verify.
Respond ONLY with JSON: {"title":"…","description":"…","keywords":"kw1, kw2, …"}`, 500)
        const j = parseJson(raw) as { title?: unknown; description?: unknown; keywords?: unknown }
        return res.status(200).json({ result: { title: str(j.title, 200), description: str(j.description, 400), keywords: str(j.keywords, 500) } })
      }

      case 'content': {
        const text = str(b.text, 6000)
        const keyword = str(b.keyword, 120)
        if (!text || !keyword) return res.status(400).json({ error: 'content is required' })
        const result = await complete(system, `Optimise this text for the keyword "${keyword}", in ${out}.
Keep the meaning and approximate length; use the keyword naturally in the first sentence, one ## heading and 2–3 times in the body (1–2% density); shorter sentences, active voice; add ## subheadings.

Text:
${text}

Respond with the optimised text only.`, 1500)
        return res.status(200).json({ result })
      }

      case 'schema': {
        const description = str(b.description, 3000)
        const type = SCHEMA_TYPES.includes(b.type) ? b.type : 'Organization'
        if (!description) return res.status(400).json({ error: 'description is required' })
        const raw = await complete(system, `Generate a complete, valid schema.org ${type} JSON-LD object for:
${description}

Site URL: ${config.siteUrl}. Use real values from the description; include all properties Google recommends for ${type}; text values in ${out}.
Respond ONLY with the JSON object.`, 1200)
        const j = parseJson(raw)
        if (!j || typeof j !== 'object') throw new Error('Invalid AI response')
        return res.status(200).json({ result: JSON.stringify(j, null, 2) })
      }

      case 'audit': {
        const a = b.analysis && typeof b.analysis === 'object' ? b.analysis : {}
        const issues: AuditIssue[] = Array.isArray(a.issues) ? a.issues.filter((i: unknown) => i && typeof i === 'object' && typeof (i as AuditIssue).code === 'string').slice(0, 30) : []
        const raw = await complete(system, `Audit of ${str(b.path, 200) || '/'} (${out} version).
Title (${Number(a.titleLen) || 0} chars): ${str(a.title, 300)}
Meta description (${Number(a.metaLen) || 0} chars): ${str(a.description, 400)}
H1: ${Array.isArray(a.h1) ? a.h1.slice(0, 3).map((x: unknown) => str(x, 200)).join(' | ') : ''}
Canonical: ${a.hasCanonical ? 'yes' : 'no'} · OG image: ${a.hasOgImage ? 'yes' : 'no'} · JSON-LD: ${Array.isArray(a.jsonLdTypes) ? a.jsonLdTypes.join(', ') || 'none' : 'none'} · Words: ${Number(a.wordCount) || 0}
Issues:
${issues.map((i, n) => `${n + 1}. ${issueText(i)}`).join('\n') || 'none'}

For each issue give a concrete fix in ${out}. Then propose a better title (≤60 chars), meta description (120–160 chars) and H1, in ${out}.
Respond ONLY with JSON: {"fixes":[{"issue":"…","fix":"…","example":"…","priority":"HIGH|MEDIUM|LOW"}],"suggested_title":"…","suggested_meta":"…","suggested_h1":"…"}`, 1500)
        const j = parseJson(raw) as Record<string, unknown>
        const fixes = Array.isArray(j.fixes) ? j.fixes.slice(0, 30).map((f: Record<string, unknown>) => ({
          issue: str(f.issue, 300), fix: str(f.fix, 1000), example: str(f.example, 1000),
          priority: ['HIGH', 'MEDIUM', 'LOW'].includes(String(f.priority).toUpperCase()) ? String(f.priority).toUpperCase() : 'MEDIUM',
        })) : []
        return res.status(200).json({ result: { fixes, suggested_title: str(j.suggested_title, 200), suggested_meta: str(j.suggested_meta, 400), suggested_h1: str(j.suggested_h1, 200) } })
      }

      case 'keywords': {
        const business = str(b.business, 3000)
        if (!business) return res.status(400).json({ error: 'description is required' })
        const raw = await complete(system, `Keyword strategy in ${out} for: ${business}
At least 20 keywords across: primary, longtail, question, competitor, niche. Suggest the target page among: / /features /pricing /integrations /migrate /academy /blog /support.
Respond ONLY with a JSON array: [{"keyword":"…","category":"primary|longtail|question|competitor|niche","intent":"informational|commercial|transactional","difficulty":"easy|medium|hard","suggestion":"/page"}]`, 1800)
        const j = parseJson(raw)
        const cats = ['primary', 'longtail', 'question', 'competitor', 'niche']
        const rows = (Array.isArray(j) ? j : []).slice(0, 60).map((k: Record<string, unknown>) => ({
          keyword: str(k.keyword, 200),
          category: cats.includes(String(k.category)) ? String(k.category) : 'niche',
          intent: ['informational', 'commercial', 'transactional'].includes(String(k.intent)) ? String(k.intent) : 'informational',
          difficulty: ['easy', 'medium', 'hard'].includes(String(k.difficulty)) ? String(k.difficulty) : 'medium',
          suggestion: str(k.suggestion, 200),
        })).filter(k => k.keyword)
        return res.status(200).json({ result: rows })
      }

      default:
        return res.status(400).json({ error: 'Invalid action' })
    }
  } catch (e) {
    const err = e as Error & { code?: string }
    console.error('[seo-ai] error:', err.message)
    if (err.code === 'ai_not_configured' || /not configured/i.test(err.message)) return res.status(503).json({ error: 'AI is not configured', code: 'ai_not_configured' })
    return res.status(502).json({ error: 'AI request failed' })
  }
}
