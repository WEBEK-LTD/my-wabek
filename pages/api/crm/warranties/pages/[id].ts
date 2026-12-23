// One QR registration page: PATCH (partial; an old link keeps working) · DELETE (registered warranties stay;
// refused with 409 has_labels while printed labels point to the page).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCrm, dbFail, isUuid } from '@/lib/crm-support/server'
import { PAGE_COLUMNS, pageLabels, pageSlugTaken, parsePageInput } from '@/lib/crm-support/warranties'

const SLUG_TAKEN = { error: 'This link is already taken. Choose another.', field: 'slug', code: 'slug_taken' }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_warranties')
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()

  if (req.method === 'DELETE') {
    const { data: own } = await db.from('warranty_registration_pages').select('id').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
    if (!own) return res.status(404).json({ error: 'Page not found' })
    let labels: number
    try { labels = await pageLabels(id) } catch (e) { return dbFail(res, 'wpages.labels', e as { message: string }) }
    if (labels) return res.status(409).json({ error: `${labels} printed labels open this page. Turn the page off instead.`, code: 'has_labels', labels })
    const { error } = await db.from('warranty_registration_pages').delete().eq('id', id).eq('user_id', caller.ownerId)
    if (error) return dbFail(res, 'wpages.delete', error)
    return res.status(200).json({ ok: true })
  }

  const parsed = parsePageInput((req.body || {}) as Record<string, unknown>, { partial: true })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  if (!Object.keys(parsed.value).length) return res.status(400).json({ error: 'Nothing to update' })
  if (parsed.value.instance_id) {
    const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', parsed.value.instance_id as string).eq('user_id', caller.ownerId).maybeSingle()
    if (!inst) parsed.value.instance_id = null
  }
  const slug = parsed.value.slug as string | undefined
  if (slug || parsed.value.ask_serial === false) {
    const { data: cur } = await db.from('warranty_registration_pages').select('slug, old_slugs, serial_mode').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
    const page = cur as { slug: string; old_slugs: string[]; serial_mode?: string } | null
    // The check of the printed serials needs the field.
    if (page?.serial_mode === 'validated' && parsed.value.ask_serial === false) parsed.value.ask_serial = true
    if (page && slug && page.slug !== slug) {
      if (await pageSlugTaken(slug, id)) return res.status(409).json(SLUG_TAKEN)
      parsed.value.old_slugs = [...page.old_slugs.filter(x => x !== slug), page.slug]
    }
  }
  const { data, error } = await db.from('warranty_registration_pages').update({ ...parsed.value, updated_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', caller.ownerId).select(PAGE_COLUMNS).maybeSingle()
  if (error) {
    if (error.code === '23505') return res.status(409).json(SLUG_TAKEN)
    return dbFail(res, 'wpages.update', error)
  }
  if (!data) return res.status(404).json({ error: 'Page not found' })
  return res.status(200).json({ page: data })
}
