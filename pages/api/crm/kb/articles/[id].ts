// GET / PUT / DELETE /api/crm/kb/articles/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm } from '@/lib/crm-support/server'
import { parseArticle, uniqueSlug } from '@/lib/crm-support/kb-api'
import { forgetKb } from '@/lib/crm-support/kb'

export const config = { api: { bodyParser: { sizeLimit: '256kb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireCrm(req, res, 'allow_knowledge_base')
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()

  const { data: current, error: findErr } = await db.from('kb_articles').select('*').eq('id', id).eq('user_id', c.ownerId).maybeSingle()
  if (findErr) return dbFail(res, 'kb-get', findErr)
  if (!current) return res.status(404).json({ error: 'Article not found' })

  if (req.method === 'GET') return res.status(200).json({ article: current })

  if (req.method === 'PUT' || req.method === 'PATCH') {
    const parsed = parseArticle(req.body, true)
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
    const v = parsed.value
    if (v.category_id) {
      const { data: cat } = await db.from('kb_categories').select('id').eq('id', v.category_id).eq('user_id', c.ownerId).maybeSingle()
      if (!cat) return res.status(400).json({ error: 'Category not found', field: 'category_id' })
    }
    const patch: Record<string, unknown> = { ...v, updated_at: new Date().toISOString() }
    if (v.slug && v.slug !== current.slug) patch.slug = await uniqueSlug(c.ownerId, v.slug, id)
    else delete patch.slug
    const { data, error } = await db.from('kb_articles').update(patch).eq('id', id).eq('user_id', c.ownerId).select('*').single()
    if (error) return dbFail(res, 'kb-update', error)
    forgetKb(c.ownerId)
    return res.status(200).json({ article: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('kb_articles').delete().eq('id', id).eq('user_id', c.ownerId)
    if (error) return dbFail(res, 'kb-delete', error)
    forgetKb(c.ownerId)
    return res.status(200).json({ ok: true })
  }

  res.setHeader('Allow', 'GET, PUT, PATCH, DELETE')
  return res.status(405).json({ error: 'Method not allowed' })
}
