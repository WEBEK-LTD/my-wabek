// GET /api/v1/kb/articles — published knowledge base articles of the account.
// Query: language (en|ar|fr|tr), category_id, updated_since (ISO), limit (1–100), offset.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1KbAuth, KB_LANGUAGES } from '@/lib/crm-support/kb-api'
import { getHelpdeskSettings, isUuid } from '@/lib/crm-support/server'
import { publicArticleUrl } from '@/lib/crm-support/kb'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ownerId = await v1KbAuth(req, res)
  if (!ownerId) return
  const { language, category_id, updated_since } = req.query
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 100)
  const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0)
  if (language !== undefined && !(KB_LANGUAGES as readonly unknown[]).includes(language)) return res.status(400).json({ error: 'Invalid language', code: 'invalid_parameter' })
  if (category_id !== undefined && !isUuid(category_id)) return res.status(400).json({ error: 'Invalid category_id', code: 'invalid_parameter' })
  if (updated_since !== undefined && Number.isNaN(Date.parse(String(updated_since)))) return res.status(400).json({ error: 'Invalid updated_since', code: 'invalid_parameter' })

  let q = supabaseAdmin().from('kb_articles')
    .select('id, title, slug, body, language, tags, is_public, category_id, kb_categories(name), created_at, updated_at', { count: 'exact' })
    .eq('user_id', ownerId).eq('status', 'published')
  if (language) q = q.eq('language', String(language))
  if (category_id) q = q.eq('category_id', String(category_id))
  if (updated_since) q = q.gte('updated_at', new Date(String(updated_since)).toISOString())
  const { data, count, error } = await q.order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
  if (error) {
    if (isMissingDbObject(error)) return res.status(503).json({ error: 'Knowledge base is not available yet', code: 'not_migrated' })
    console.error('[v1/kb/articles]', error.message)
    return res.status(500).json({ error: 'Failed to load articles' })
  }
  const settings = await getHelpdeskSettings(ownerId)
  return res.status(200).json({
    articles: (data || []).map((r: Record<string, any>) => ({
      id: r.id, title: r.title, slug: r.slug, body: r.body, language: r.language, tags: r.tags || [],
      category: r.category_id ? { id: r.category_id, name: r.kb_categories?.name || null } : null,
      public_url: publicArticleUrl(settings, r), created_at: r.created_at, updated_at: r.updated_at,
    })),
    total: count ?? null, limit, offset,
  })
}
