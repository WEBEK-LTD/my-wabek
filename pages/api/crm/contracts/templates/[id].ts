// One contract template — get / update / delete.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm, str } from '@/lib/crm-support/server'
import { isLanguage } from '@/lib/crm-support/contracts-core'
import { templateVariables } from '@/lib/crm-support/template'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_esign')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('contract_templates').select('*').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
    if (error) return dbFail(res, 'contract-template', error)
    if (!data) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ template: { ...data, variables: templateVariables(data.body) } })
  }

  if (req.method === 'PUT') {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (req.body?.name !== undefined) {
      const name = str(req.body.name, 120)
      if (!name) return res.status(400).json({ error: 'Name is required', code: 'name_required' })
      patch.name = name
    }
    if (req.body?.body !== undefined) {
      if (typeof req.body.body !== 'string' || !req.body.body.trim()) return res.status(400).json({ error: 'Template text is required', code: 'body_required' })
      patch.body = req.body.body.slice(0, 50_000)
    }
    if (req.body?.language !== undefined) {
      if (!isLanguage(req.body.language)) return res.status(400).json({ error: 'Invalid language' })
      patch.language = req.body.language
    }
    const { data, error } = await db.from('contract_templates').update(patch).eq('id', id).eq('user_id', caller.ownerId).select('*').maybeSingle()
    if (error) return dbFail(res, 'contract-template', error)
    if (!data) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ template: { ...data, variables: templateVariables(data.body) } })
  }

  if (req.method === 'DELETE') {
    // Contracts already created keep their frozen text (template_id → NULL).
    const { error } = await db.from('contract_templates').delete().eq('id', id).eq('user_id', caller.ownerId)
    if (error) return dbFail(res, 'contract-template', error)
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
