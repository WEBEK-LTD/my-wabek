// QR registration pages (#80).
//   GET  /api/crm/warranties/pages → { pages, base_url } (labels: printed labels that open the page)
//   POST /api/crm/warranties/pages { slug, title, product_name, warranty_months, ask_serial?, welcome_message?, instance_id?, tag? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, appBaseUrl } from '@/lib/crm-support/server'
import { PAGE_COLUMNS, pageSlugTaken, parsePageInput } from '@/lib/crm-support/warranties'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('warranty_registration_pages').select(`${PAGE_COLUMNS}, labels:warranty_serials(count)`).eq('user_id', caller.ownerId).neq('labels.status', 'void').order('created_at', { ascending: false }).limit(200)
    if (error) return dbFail(res, 'wpages.list', error)
    const pages = ((data || []) as unknown as { labels: { count: number }[] }[]).map(p => ({ ...p, labels: p.labels?.[0]?.count || 0 }))
    return res.status(200).json({ pages, base_url: `${appBaseUrl()}/warranty/` })
  }

  const parsed = parsePageInput((req.body || {}) as Record<string, unknown>, { partial: false })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  if (parsed.value.instance_id) {
    const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', parsed.value.instance_id as string).eq('user_id', caller.ownerId).maybeSingle()
    if (!inst) parsed.value.instance_id = null
  }
  const taken = await pageSlugTaken(parsed.value.slug as string)
  const { data, error } = taken ? { data: null, error: { code: '23505', message: 'slug of another page' } } : await db.from('warranty_registration_pages').insert({ ...parsed.value, user_id: caller.ownerId }).select(PAGE_COLUMNS).single()
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This link is already taken. Choose another.', field: 'slug', code: 'slug_taken' })
    return dbFail(res, 'wpages.create', error)
  }
  return res.status(201).json({ page: data })
}
