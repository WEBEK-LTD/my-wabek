// GET/PUT/DELETE /api/commerce/price-lists/:id
// PUT { ...list, items?: [{ product_id, price }] } (items replaces the fixed prices)
// POST { action: 'assign' | 'unassign', contact_ids: [] } — customers who buy with this list
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { validatePriceList } from '@/lib/commerce/validate'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { applyAccess, idsInAccess, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT', 'DELETE', 'POST'])) return
  const c = await requireCommerce(req, res, { feature: 'price_lists' })
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Price list not found' })
  const db = supabaseAdmin()
  try {
    const { data: list } = await db.from('commerce_price_lists').select('*').eq('id', id).eq('user_id', c.ownerId).maybeSingle()
    if (!list) return res.status(404).json({ error: 'Price list not found' })
    if (req.method === 'DELETE') {
      const { error } = await db.from('commerce_price_lists').delete().eq('id', id).eq('user_id', c.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const b = body(req)
    const access = await recordAccess(c.user)
    if (req.method === 'POST') {
      let ids = (Array.isArray(b.contact_ids) ? b.contact_ids : []).filter(isUuid).slice(0, 500)
      // Or by phone number (contacts are matched with and without "+").
      const phones = (Array.isArray(b.phones) ? b.phones : []).map((x: unknown) => String(x).replace(/\D/g, '')).filter((x: string) => x.length >= 7).slice(0, 100)
      if (!ids.length && phones.length) {
        const { data: found } = await db.from('contacts').select('id').eq('user_id', c.ownerId).in('phone', [...phones, ...phones.map((x: string) => `+${x}`)])
        ids = await idsInAccess(access, 'contact', (found || []).map(r => r.id))
        if (!ids.length) return res.status(404).json({ error: 'No contact with this number', code: 'contact_not_found' })
      }
      ids = await idsInAccess(access, 'contact', ids)
      if (!ids.length) return res.status(400).json({ error: 'Choose customers', code: 'invalid' })
      if (b.action === 'unassign') {
        const { error } = await db.from('commerce_customer_price_lists').delete().eq('user_id', c.ownerId).eq('price_list_id', id).in('contact_id', ids)
        if (error) throw error
      } else {
        const { data: owned } = await db.from('contacts').select('id').eq('user_id', c.ownerId).in('id', ids)
        const rows = (owned || []).map(r => ({ user_id: c.ownerId, contact_id: r.id, price_list_id: id }))
        if (rows.length) {
          const { error } = await db.from('commerce_customer_price_lists').upsert(rows, { onConflict: 'user_id,contact_id' })
          if (error) throw error
        }
      }
    }
    if (req.method === 'PUT') {
      const v = validatePriceList({ ...list, ...b })
      if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
      const { error } = await db.from('commerce_price_lists').update({ ...v.values, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      if (Array.isArray(b.items)) {
        const items = b.items.filter((i: any) => isUuid(i?.product_id) && Number(i?.price) >= 0).slice(0, 2000)
        const { data: owned } = items.length ? await db.from('commerce_products').select('id').eq('user_id', c.ownerId).in('id', items.map((i: any) => i.product_id)) : { data: [] }
        const ok = new Set((owned || []).map(r => r.id))
        await db.from('commerce_price_list_items').delete().eq('price_list_id', id)
        const rows = items.filter((i: any) => ok.has(i.product_id)).map((i: any) => ({ user_id: c.ownerId, price_list_id: id, product_id: i.product_id, price: Number(i.price) }))
        if (rows.length) { const { error: e2 } = await db.from('commerce_price_list_items').insert(rows); if (e2) throw e2 }
      }
    }
    const [{ data: fresh }, { data: items }, { data: customers }] = await Promise.all([
      db.from('commerce_price_lists').select('*').eq('id', id).maybeSingle(),
      db.from('commerce_price_list_items').select('product_id, price').eq('price_list_id', id),
      db.from('commerce_customer_price_lists').select('contact_id').eq('price_list_id', id).limit(1000),
    ])
    const contactIds = (customers || []).map(r => r.contact_id)
    const { data: contacts } = contactIds.length ? await applyAccess(db.from('contacts').select('id, name, phone').in('id', contactIds), access, 'contact') : { data: [] }
    return res.status(200).json({ price_list: fresh, items: items || [], customers: contacts || [] })
  } catch (e) { return sendError(res, e, 'price list') }
}
