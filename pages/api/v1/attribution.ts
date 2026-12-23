import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { normalizePhone } from '@/lib/crm-qw/logic'
import { v1Auth } from '@/lib/crm-qw/api-v1'
import { apiOutOfScope } from '@/lib/governance/scope'

// GET /api/v1/attribution?phone=<international number> — where a contact came from:
// the Click-to-WhatsApp ad / post or tracked WhatsApp link of their first message, plus later touches.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = await v1Auth(req, res, 'contacts:read', 'ads')
  if (!auth) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const phone = normalizePhone(req.query.phone)
  if (!phone) return res.status(400).json({ error: 'phone is required (international format)' })
  const db = supabaseAdmin()
  const { data: contacts } = await db.from('contacts').select('id, name, phone').eq('user_id', auth.userId).in('phone', [phone, `+${phone}`]).limit(1)
  const contact = contacts?.[0]
  if (!contact || await apiOutOfScope(auth, 'contact', contact.id)) return res.status(404).json({ error: 'Contact not found' })
  const { data: touches, error } = await db.from('crm_attributions')
    .select('kind, first_touch, source_type, source_id, source_url, headline, ctwa_clid, link_id, channel, source_label, created_at')
    .eq('user_id', auth.userId).eq('contact_id', contact.id).order('created_at', { ascending: true }).limit(50)
  if (error) return res.status(503).json({ error: 'Attribution is not available right now' })
  const linkIds = Array.from(new Set((touches || []).map(t => t.link_id).filter(Boolean)))
  const { data: links } = linkIds.length ? await db.from('crm_wa_links').select('id, name, code').in('id', linkIds) : { data: [] as { id: string; name: string; code: string }[] }
  const byId = new Map((links || []).map(l => [l.id, l]))
  const shape = (t: Record<string, any>) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
    type: t.kind === 'ctwa_ad' ? (t.source_type === 'post' ? 'ctwa_post' : 'ctwa_ad') : 'wa_link',
    ad_id: t.source_id || null, source_url: t.source_url || null, headline: t.headline || null, ctwa_clid: t.ctwa_clid || null,
    link: t.link_id ? { id: t.link_id, name: byId.get(t.link_id)?.name || null, code: byId.get(t.link_id)?.code || null } : null,
    channel: t.channel || null, source_label: t.source_label || null, at: t.created_at,
  })
  const first = (touches || []).find(t => t.first_touch)
  return res.status(200).json({ contact: { id: contact.id, name: contact.name, phone: contact.phone }, first_touch: first ? shape(first) : null, touches: (touches || []).map(shape) })
}
