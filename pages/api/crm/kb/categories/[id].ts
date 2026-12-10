// PUT / DELETE /api/crm/kb/categories/:id (articles of a deleted category become uncategorised)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm, str } from '@/lib/crm-support/server'
import { forgetKb } from '@/lib/crm-support/kb'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireCrm(req, res, 'allow_knowledge_base')
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()

  if (req.method === 'PUT') {
    const name = str(req.body?.name, 80)
    if (!name) return res.status(400).json({ error: 'Name is required', field: 'name' })
    const { data, error } = await db.from('kb_categories').update({ name }).eq('id', id).eq('user_id', c.ownerId).select('id, name, sort_order').maybeSingle()
    if (error) return dbFail(res, 'kb-cat-update', error)
    if (!data) return res.status(404).json({ error: 'Category not found' })
    forgetKb(c.ownerId)
    return res.status(200).json({ category: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('kb_categories').delete().eq('id', id).eq('user_id', c.ownerId)
    if (error) return dbFail(res, 'kb-cat-delete', error)
    forgetKb(c.ownerId)
    return res.status(200).json({ ok: true })
  }

  res.setHeader('Allow', 'PUT, DELETE')
  return res.status(405).json({ error: 'Method not allowed' })
}
