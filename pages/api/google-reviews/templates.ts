import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'

const MAX_TEMPLATES = 50

// Saved replies ({name} = reviewer's first name, {business} = the location's name).
//   GET → { templates }   POST { name, body } → create   PUT { id, name?, body? }   DELETE ?id=
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_google_reviews' })
  if (!ctx) return
  const { db, ownerId } = ctx
  const b = (req.body || {}) as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : undefined
  const body = typeof b.body === 'string' ? b.body.trim().slice(0, 4000) : undefined
  const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)
  try {
    if (req.method === 'GET') {
      const { data, error } = await db.from('google_review_templates').select('id, name, body, updated_at').eq('user_id', ownerId).order('name')
      if (error) throw error
      return res.status(200).json({ templates: data || [] })
    }
    if (req.method === 'POST') {
      if (!name || !body) return res.status(400).json({ error: 'name and body required', code: 'invalid_fields' })
      const { count } = await db.from('google_review_templates').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      if ((count || 0) >= MAX_TEMPLATES) return res.status(400).json({ error: 'Too many saved replies', code: 'limit' })
      const { data, error } = await db.from('google_review_templates').insert({ user_id: ownerId, name, body }).select('id, name, body, updated_at').single()
      if (error) throw error
      return res.status(201).json({ template: data })
    }
    if (req.method === 'PUT') {
      if (!isId(b.id) || (name === '' || body === '') || (name === undefined && body === undefined)) return res.status(400).json({ error: 'Invalid template', code: 'invalid_fields' })
      const { data, error } = await db.from('google_review_templates').update({ ...(name ? { name } : {}), ...(body ? { body } : {}), updated_at: new Date().toISOString() })
        .eq('id', b.id).eq('user_id', ownerId).select('id, name, body, updated_at').maybeSingle()
      if (error) throw error
      if (!data) return res.status(404).json({ error: 'Not found' })
      return res.status(200).json({ template: data })
    }
    if (req.method === 'DELETE') {
      if (!isId(req.query.id)) return res.status(400).json({ error: 'Invalid template', code: 'invalid_fields' })
      const { error } = await db.from('google_review_templates').delete().eq('id', req.query.id).eq('user_id', ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return chDbError(res, e, 'google-reviews templates')
  }
}
