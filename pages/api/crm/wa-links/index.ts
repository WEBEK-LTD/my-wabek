import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitByKey } from '@/lib/middleware'
import { newLinkCode } from '@/lib/crm-qw/logic'
import { actorOf, audit, dbError, loadSettings, qwPlan, requireQwAccess, upgradeError, withinLimit } from '@/lib/crm-qw/server'
import { randomInt } from 'crypto'
import { selectAll } from '@/lib/reports/server'
import { salesOf } from '@/lib/crm-qw/sales'
import { currentPhone, linkFields } from '@/lib/crm-qw/links'
import { httpsUrl, linkableNumbers, waPhoneDigits } from '@/lib/crm-qw/share-card'

// GET  /api/crm/wa-links → links with clicks, leads, conversions + plan usage + numbers
// POST /api/crm/wa-links { name, channel, source_label?, prefilled_text?, instance_id,
//                          share_title?, share_description?, share_image_url?, share_image_width?, share_image_height? }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const plan = await qwPlan(user.userId)
    if (req.method === 'GET') {
      const [{ data: links, error }, { data: numbers }, { data: wl }] = await Promise.all([
        db.from('crm_wa_links').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(500),
        // '*' on purpose: not every database has the optional `name` column, and
        // naming a missing column makes the whole select fail (→ no numbers).
        db.from('whatsapp_instances').select('*').eq('user_id', user.userId).order('created_at'),
        db.from('white_label_settings').select('brand_name, brand_logo').eq('user_id', user.userId).maybeSingle(),
      ])
      if (error) throw error
      const ids = (links || []).map(l => l.id)
      const leads = new Map<string, Set<string>>()
      const messages = new Map<string, number>()
      const since = new Map<string, string>() // contact → first message from one of the links
      if (ids.length) {
        const touches = await selectAll(db.from('crm_attributions').select('link_id, contact_id, first_touch, created_at').eq('user_id', user.userId).not('link_id', 'is', null).order('created_at').order('id'))
        for (const t of touches) {
          messages.set(t.link_id, (messages.get(t.link_id) || 0) + 1)
          if (t.first_touch && t.contact_id) {
            if (!leads.has(t.link_id)) leads.set(t.link_id, new Set())
            leads.get(t.link_id)!.add(t.contact_id)
            if (!since.has(t.contact_id)) since.set(t.contact_id, t.created_at)
          }
        }
      }
      const { ads } = await loadSettings(db, user.userId)
      const won = new Set((await salesOf(db, user.userId, since, { conversion: ads.conversion })).map(x => x.contactId))
      return res.status(200).json({
        links: (links || []).map(l => {
          const set = leads.get(l.id) || new Set<string>()
          return { ...l, phone: currentPhone(l, (numbers || []).find(n => n.id === l.instance_id)), leads: set.size, messages: messages.get(l.id) || 0, conversions: Array.from(set).filter(c => won.has(c)).length }
        }),
        numbers: linkableNumbers(numbers),
        // What the share card falls back to (same rules as /w/<code> for crawlers).
        share_defaults: { business_name: wl?.brand_name || null, logo_url: httpsUrl(wl?.brand_logo) },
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
    const phone = waPhoneDigits(inst?.phone_number)
    if (!inst || !phone) return res.status(400).json({ error: 'Choose a WhatsApp number with a phone number', code: 'invalid_number' })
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
