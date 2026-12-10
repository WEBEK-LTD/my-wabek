// GET  /api/crm/kb/articles — every article of the account (drafts included) + categories + plan limit.
// POST /api/crm/kb/articles — create an article (plans.max_kb_articles).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, planLimit, requireCrm } from '@/lib/crm-support/server'
import { parseArticle, uniqueSlug } from '@/lib/crm-support/kb-api'
import { slugify } from '@/lib/crm-support/kb-search'
import { forgetKb } from '@/lib/crm-support/kb'

export const config = { api: { bodyParser: { sizeLimit: '256kb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireCrm(req, res, 'allow_knowledge_base')
  if (!c) return
  const db = supabaseAdmin()
  const limit = planLimit(c.plan, 'max_kb_articles')

  if (req.method === 'GET') {
    const [arts, cats] = await Promise.all([
      db.from('kb_articles')
        .select('id, title, slug, body, language, tags, status, is_public, use_for_ai, views, ai_uses, category_id, created_at, updated_at')
        .eq('user_id', c.ownerId).order('updated_at', { ascending: false }).limit(1000),
      db.from('kb_categories').select('id, name, sort_order').eq('user_id', c.ownerId).order('sort_order').order('name'),
    ])
    if (arts.error) return dbFail(res, 'kb-list', arts.error)
    if (cats.error) return dbFail(res, 'kb-cats', cats.error)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ articles: arts.data || [], categories: cats.data || [], limit, count: arts.data?.length || 0 })
  }

  if (req.method === 'POST') {
    const parsed = parseArticle(req.body, false)
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
    if (limit === 0) return res.status(403).json({ error: 'Your plan does not include knowledge base articles.', code: 'plan_limit', upgrade_required: true, limit })
    if (limit > 0) {
      const { count, error } = await db.from('kb_articles').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId)
      if (error) return dbFail(res, 'kb-count', error)
      if ((count || 0) >= limit) return res.status(403).json({ error: `Your plan allows ${limit} articles. Upgrade your plan to add more.`, code: 'plan_limit', upgrade_required: true, limit })
    }
    const v = parsed.value
    if (v.category_id) {
      const { data: cat } = await db.from('kb_categories').select('id').eq('id', v.category_id).eq('user_id', c.ownerId).maybeSingle()
      if (!cat) return res.status(400).json({ error: 'Category not found', field: 'category_id' })
    }
    const slug = await uniqueSlug(c.ownerId, v.slug || slugify(v.title || '', `article-${Date.now().toString(36)}`))
    const { data, error } = await db.from('kb_articles').insert({
      user_id: c.ownerId, title: v.title, slug, body: v.body ?? '', language: v.language || 'en',
      category_id: v.category_id || null, tags: v.tags || [], status: v.status || 'draft',
      is_public: v.is_public ?? true, use_for_ai: v.use_for_ai ?? true, created_by: c.actorId,
    }).select('*').single()
    if (error) return dbFail(res, 'kb-create', error)
    forgetKb(c.ownerId)
    return res.status(201).json({ article: data })
  }

  res.setHeader('Allow', 'GET, POST')
  return res.status(405).json({ error: 'Method not allowed' })
}
