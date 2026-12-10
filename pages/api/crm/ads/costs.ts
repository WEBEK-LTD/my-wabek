import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { actorOf, audit, dbError, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'

// GET    /api/crm/ads/costs?source_key= → spend entries (+ known ads and links to pick from)
// POST   /api/crm/ads/costs { source_key, period_start, period_end, amount, currency?, note? }
// DELETE /api/crm/ads/costs?id=   (manual entries only)
const KEY = /^(ad:[A-Za-z0-9_.:-]{1,64}|link:[0-9a-f-]{36}|campaign:[A-Za-z0-9_.:-]{1,64})$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const plan = await qwPlan(user.userId)
    if (!plan.features.allow_ads_attribution) return res.status(403).json(upgradeError('allow_ads_attribution'))
    if (req.method === 'GET') {
      let q = db.from('crm_ad_costs').select('id, source_key, period_start, period_end, amount, currency, origin, note, created_at').eq('user_id', user.userId)
      if (typeof req.query.source_key === 'string' && KEY.test(req.query.source_key)) q = q.eq('source_key', req.query.source_key)
      const [{ data: costs, error }, { data: ads }, { data: links }] = await Promise.all([
        q.order('period_start', { ascending: false }).limit(500),
        db.from('crm_ads').select('ad_id, ad_name, campaign_id, campaign_name').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(500),
        db.from('crm_wa_links').select('id, name, channel').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(500),
      ])
      if (error) throw error
      return res.status(200).json({ costs: costs || [], ads: ads || [], links: links || [] })
    }
    if (req.method === 'POST') {
      const b = req.body || {}
      const key = String(b.source_key || '')
      if (!KEY.test(key)) return res.status(400).json({ error: 'Choose an ad, campaign or link', code: 'invalid_source' })
      if (!DATE.test(String(b.period_start)) || !DATE.test(String(b.period_end)) || b.period_end < b.period_start) return res.status(400).json({ error: 'Invalid period', code: 'invalid_period' })
      const amount = Number(b.amount)
      if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return res.status(400).json({ error: 'Invalid amount', code: 'invalid_amount' })
      if (key.startsWith('link:')) {
        const { data: link } = await db.from('crm_wa_links').select('id').eq('id', key.slice(5)).eq('user_id', user.userId).maybeSingle()
        if (!link) return res.status(400).json({ error: 'Link not found', code: 'invalid_source' })
      }
      if (key.startsWith('ad:') && typeof b.ad_name === 'string' && b.ad_name.trim()) {
        await db.from('crm_ads').upsert({ user_id: user.userId, ad_id: key.slice(3), ad_name: b.ad_name.trim().slice(0, 200) }, { onConflict: 'user_id,ad_id', ignoreDuplicates: true })
      }
      const { data, error } = await db.from('crm_ad_costs').insert({
        user_id: user.userId, source_key: key, period_start: b.period_start, period_end: b.period_end,
        amount: Math.round(amount * 100) / 100, currency: typeof b.currency === 'string' ? b.currency.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) || null : null,
        origin: 'manual', note: typeof b.note === 'string' ? b.note.slice(0, 300) : null, created_by: actorOf(user).actorId,
      }).select('*').single()
      if (error) throw error
      await audit(db, { userId: user.userId, entity: 'cost', entityId: data.id, action: 'created', detail: { source_key: key, amount }, ...actorOf(user) })
      return res.status(201).json({ cost: data })
    }
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
      const { error } = await db.from('crm_ad_costs').delete().eq('id', id).eq('user_id', user.userId).eq('origin', 'manual')
      if (error) throw error
      await audit(db, { userId: user.userId, entity: 'cost', entityId: id, action: 'deleted', ...actorOf(user) })
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'ad costs')
  }
}
