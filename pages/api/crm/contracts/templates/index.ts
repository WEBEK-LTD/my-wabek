// Contract templates — list / create (Business plan: allow_esign).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, requireCrm, str } from '@/lib/crm-support/server'
import { isLanguage } from '@/lib/crm-support/contracts-core'
import { templateVariables } from '@/lib/crm-support/template'
import { pickInstance, providerOf } from '@/lib/crm-support/messaging'
import { loadKindTemplates } from '@/lib/wa-message-templates'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_esign')
  if (!caller) return
  const db = supabaseAdmin()

  if (req.method === 'GET' && req.query.check === 'code') {
    // ?check=code: contracts go out from an official number that has no template for the signing code yet.
    const inst = await pickInstance(caller.ownerId)
    const missing = !!inst && providerOf(inst) === 'cloud_api' && !(await loadKindTemplates(caller.ownerId, ['contracts_code'])).length
    return res.status(200).json({ code_template_missing: missing })
  }

  if (req.method === 'GET') {
    const { data, error } = await db.from('contract_templates').select('*').eq('user_id', caller.ownerId).order('updated_at', { ascending: false }).limit(200)
    if (error) return dbFail(res, 'contract-templates', error)
    return res.status(200).json({ templates: (data || []).map(t => ({ ...t, variables: templateVariables(t.body) })) })
  }

  if (req.method === 'POST') {
    const name = str(req.body?.name, 120)
    const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 50_000) : ''
    if (!name) return res.status(400).json({ error: 'Name is required', code: 'name_required' })
    if (!body.trim()) return res.status(400).json({ error: 'Template text is required', code: 'body_required' })
    const language = isLanguage(req.body?.language) ? req.body.language : 'en'
    const { data, error } = await db.from('contract_templates').insert({ user_id: caller.ownerId, name, body, language }).select('*').single()
    if (error) return dbFail(res, 'contract-templates', error)
    return res.status(201).json({ template: { ...data, variables: templateVariables(data.body) } })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
