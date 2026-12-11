// POST   /api/crm/tickets/categories            { name, color }
// PATCH  /api/crm/tickets/categories?id=…       { name?, color?, sort_order? }
// DELETE /api/crm/tickets/categories?id=…
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm, str } from '@/lib/crm-support/server'

export const CATEGORY_COLORS = ['teal', 'violet', 'amber', 'rose', 'sky', 'lime', 'slate'] as const
const color = (v: unknown) => ((CATEGORY_COLORS as readonly string[]).includes(String(v)) ? String(v) : 'teal')

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId } = caller
  const db = supabaseAdmin()
  const b = (req.body || {}) as Record<string, unknown>

  if (req.method === 'POST') {
    const name = str(b.name, 80)
    if (!name) return res.status(400).json({ error: 'name is required' })
    const { count } = await db.from('helpdesk_categories').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
    if ((count || 0) >= 50) return res.status(400).json({ error: 'Up to 50 categories', code: 'limit' })
    const { data, error } = await db.from('helpdesk_categories').insert({ user_id: ownerId, name, color: color(b.color), sort_order: count || 0 }).select('*').single()
    if (error) return dbFail(res, 'categories.create', error)
    return res.status(201).json({ category: data })
  }

  const id = req.query.id
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })

  if (req.method === 'PATCH') {
    const patch: Record<string, unknown> = {}
    if (b.name !== undefined) { const n = str(b.name, 80); if (!n) return res.status(400).json({ error: 'Invalid name' }); patch.name = n }
    if (b.color !== undefined) patch.color = color(b.color)
    if (typeof b.sort_order === 'number') patch.sort_order = Math.max(0, Math.min(1000, Math.round(b.sort_order)))
    const { data, error } = await db.from('helpdesk_categories').update(patch).eq('id', id).eq('user_id', ownerId).select('*').maybeSingle()
    if (error) return dbFail(res, 'categories.update', error)
    if (!data) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ category: data })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('helpdesk_categories').delete().eq('id', id).eq('user_id', ownerId)
    if (error) return dbFail(res, 'categories.delete', error)
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
