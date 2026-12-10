import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitByKey } from '@/lib/middleware'
import { newLinkCode } from '@/lib/crm-qw/logic'
import { actorOf, audit, dbError, qwPlan, requireQwAccess, upgradeError, withinLimit } from '@/lib/crm-qw/server'
import { randomInt } from 'crypto'
import { linkFields } from '@/lib/crm-qw/links'

// GET  /api/crm/wa-links → links with clicks, leads, conversions + plan usage + numbers
// POST /api/crm/wa-links { name, channel, source_label?, prefilled_text?, instance_id }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const plan = await qwPlan(user.userId)
    if (req.method === 'GET') {
      const [{ data: links, error }, { data: numbers }] = await Promise.all([
        db.from('crm_wa_links').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(500),
        db.from('whatsapp_instances').select('id, name, display_name, phone_number, status, is_default').eq('user_id', user.userId).order('created_at'),
      ])
      if (error) throw error
      const ids = (links || []).map(l => l.id)
      const leads = new Map<string, Set<string>>()
      const messages = new Map<string, number>()
      if (ids.length) {
        const { data: touches } = await db.from('crm_attributions').select('link_id, contact_id, first_touch').eq('user_id', user.userId).in('link_id', ids).limit(20000)
        for (const t of touches || []) {
          messages.set(t.link_id, (messages.get(t.link_id) || 0) + 1)
          if (t.first_touch && t.contact_id) {
            if (!leads.has(t.link_id)) leads.set(t.link_id, new Set())
            leads.get(t.link_id)!.add(t.contact_id)
          }
        }
      }
      const allContacts = Array.from(new Set(Array.from(leads.values()).flatMap(s => Array.from(s))))
      const won = new Set<string>()
      for (let i = 0; i < allContacts.length; i += 200) {
        const { data: orders } = await db.from('crm_orders').select('contact_id, status, payment_status').eq('user_id', user.userId).in('contact_id', allContacts.slice(i, i + 200))
        for (const o of orders || []) if (o.payment_status === 'paid' || o.status === 'confirmed' || o.status === 'rescheduled') won.add(o.contact_id)
      }
      return res.status(200).json({
        links: (links || []).map(l => {
          const set = leads.get(l.id) || new Set<string>()
          return { ...l, leads: set.size, messages: messages.get(l.id) || 0, conversions: Array.from(set).filter(c => won.has(c)).length }
        }),
        numbers: (numbers || []).filter(n => n.phone_number),
        plan: { allowed: plan.features.allow_wa_links, limit: plan.limits.max_wa_links, used: (links || []).length },
      })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

    if (!plan.features.allow_wa_links) return res.status(403).json(upgradeError('allow_wa_links'))
    const { count } = await db.from('crm_wa_links').select('id', { count: 'exact', head: true }).eq('user_id', user.userId)
    if (!withinLimit(plan.limits.max_wa_links, count || 0)) return res.status(403).json({ error: `Your plan allows ${plan.limits.max_wa_links} tracked links. Upgrade to add more.`, code: 'plan_limit', limit: plan.limits.max_wa_links, upgrade_required: true })
    if (!(await rateLimitByKey(res, `crm:wa-links:create:${user.userId}`, { maxRequests: 60, windowMs: 3600000 }))) return
    const b = (req.body || {}) as Record<string, unknown>
    const fields = linkFields({ channel: 'other', ...b, name: b.name ?? '' })
    if ('error' in fields) return res.status(400).json({ error: fields.error, code: 'invalid_link' })
    const { data: inst } = await db.from('whatsapp_instances').select('id, phone_number').eq('id', String(b.instance_id || '')).eq('user_id', user.userId).maybeSingle()
    const phone = String(inst?.phone_number || '').replace(/\D/g, '')
    if (!inst || phone.length < 8) return res.status(400).json({ error: 'Choose a WhatsApp number with a phone number', code: 'invalid_number' })
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = newLinkCode(() => randomInt(0, 1_000_000) / 1_000_000, attempt < 4 ? 6 : 7)
      const { data, error } = await db.from('crm_wa_links').insert({ user_id: user.userId, instance_id: inst.id, phone, code, created_by: actorOf(user).actorId, ...fields }).select('*').single()
      if (!error) {
        await audit(db, { userId: user.userId, entity: 'link', entityId: data.id, action: 'created', detail: { code, channel: data.channel }, ...actorOf(user) })
        return res.status(201).json({ link: { ...data, leads: 0, messages: 0, conversions: 0 } })
      }
      if (error.code !== '23505') throw error
    }
    return res.status(500).json({ error: 'Could not create the link. Please try again.' })
  } catch (e) {
    return dbError(res, e, 'wa links')
  }
}
