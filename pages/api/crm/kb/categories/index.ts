// GET / POST /api/crm/kb/categories
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, requireCrm, str } from '@/lib/crm-support/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireCrm(req, res, 'allow_knowledge_base')
  if (!c) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('kb_categories').select('id, name, sort_order').eq('user_id', c.ownerId).order('sort_order').order('name')
    if (error) return dbFail(res, 'kb-cats', error)
    return res.status(200).json({ categories: data || [] })
  }

  if (req.method === 'POST') {
    const name = str(req.body?.name, 80)
    if (!name) return res.status(400).json({ error: 'Name is required', field: 'name' })
    const { count } = await db.from('kb_categories').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId)
    if ((count || 0) >= 100) return res.status(400).json({ error: 'You can have up to 100 categories' })
    const { data, error } = await db.from('kb_categories').insert({ user_id: c.ownerId, name, sort_order: count || 0 }).select('id, name, sort_order').single()
    if (error) return dbFail(res, 'kb-cat-create', error)
    return res.status(201).json({ category: data })
  }

  res.setHeader('Allow', 'GET, POST')
  return res.status(405).json({ error: 'Method not allowed' })
}
