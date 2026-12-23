import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { actorOf, audit, dbError, requireQwAccess } from '@/lib/crm-qw/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'
import { linkFields } from '@/lib/crm-qw/links'
import { waPhoneDigits } from '@/lib/crm-qw/share-card'

// GET    /api/crm/wa-links/:id → link + clicks per day (last 30 days) + latest leads
// PATCH  /api/crm/wa-links/:id { name?, channel?, source_label?, prefilled_text?, is_active?, instance_id?,
//                               share_title?, share_description?, share_image_url?, share_image_width?, share_image_height? }
//        instance_id moves the link to another number (the code and QR stay the same).
// DELETE /api/crm/wa-links/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: link, error } = await db.from('crm_wa_links').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (error) throw error
    if (!link) return res.status(404).json({ error: 'Link not found' })

    if (req.method === 'GET') {
      const since = new Date(Date.now() - 29 * 86400000)
      since.setUTCHours(0, 0, 0, 0)
      const [{ data: clicks }, { data: touches }] = await Promise.all([
        db.from('crm_wa_link_clicks').select('clicked_at, country, device').eq('link_id', id).gte('clicked_at', since.toISOString()).limit(20000),
        db.from('crm_attributions').select('contact_id, first_touch, created_at').eq('user_id', user.userId).eq('link_id', id).order('created_at', { ascending: false }).limit(50),
      ])
      const days = new Map<string, { clicks: number; leads: number }>()
      for (let d = since.getTime(); d <= Date.now(); d += 86400000) days.set(new Date(d).toISOString().slice(0, 10), { clicks: 0, leads: 0 })
      const devices: Record<string, number> = {}
      for (const c of clicks || []) {
        const d = days.get(String(c.clicked_at).slice(0, 10)); if (d) d.clicks++
        devices[c.device || 'other'] = (devices[c.device || 'other'] || 0) + 1
      }
      for (const t of touches || []) { if (!t.first_touch) continue; const d = days.get(String(t.created_at).slice(0, 10)); if (d) d.leads++ }
      const contactIds = Array.from(new Set((touches || []).map(t => t.contact_id).filter(Boolean)))
      const { data: contacts } = contactIds.length ? await applyAccess(db.from('contacts').select('id, name, phone').in('id', contactIds), await recordAccess(user), 'contact') : { data: [] as { id: string; name: string | null; phone: string }[] }
      const byId = new Map((contacts || []).map(c => [c.id, c]))
      return res.status(200).json({
        link, daily: Array.from(days.entries()).map(([date, v]) => ({ date, ...v })), devices,
        leads: (touches || []).filter(t => byId.has(t.contact_id)).map(t => ({ ...byId.get(t.contact_id), first_touch: t.first_touch, created_at: t.created_at })),
      })
    }
    if (req.method === 'PATCH') {
      const fields = linkFields(req.body || {})
      if ('error' in fields) return res.status(400).json({ error: fields.error, code: 'invalid_link' })
      const b = (req.body || {}) as Record<string, unknown>
      if (b.instance_id !== undefined && b.instance_id !== link.instance_id) {
        const { data: inst } = await db.from('whatsapp_instances').select('id, phone_number').eq('id', String(b.instance_id || '')).eq('user_id', user.userId).maybeSingle()
        const phone = waPhoneDigits(inst?.phone_number)
        if (!inst || !phone) return res.status(400).json({ error: 'Choose a WhatsApp number with a phone number', code: 'invalid_number' })
        fields.instance_id = inst.id
        fields.phone = phone
      }
      const { data, error: uErr } = await db.from('crm_wa_links').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.userId).select('*').single()
      if (uErr) throw uErr
      await audit(db, { userId: user.userId, entity: 'link', entityId: id, action: 'updated', detail: fields, ...actorOf(user) })
      return res.status(200).json({ link: data })
    }
    if (req.method === 'DELETE') {
      const { error: dErr } = await db.from('crm_wa_links').delete().eq('id', id).eq('user_id', user.userId)
      if (dErr) throw dErr
      await audit(db, { userId: user.userId, entity: 'link', entityId: id, action: 'deleted', detail: { code: link.code, name: link.name }, ...actorOf(user) })
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'wa link')
  }
}
