import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { createVideos, type TemplateRow } from '@/lib/voice-video/video/jobs'
import { findOrCreateContact } from '@/lib/voice-video/server'
import { toE164 } from '@/lib/voice-video/voice/rules'
import { applyAccess, branchContact, CUSTOMER_NOT_OPEN, newContactFields, recordVisible } from '@/lib/governance/scope'

const STATUSES = ['queued', 'rendering', 'ready', 'sending', 'sent', 'failed', 'cancelled']

/**
 * GET  /api/ai-videos/videos?campaign_id=&status=&before=
 * POST /api/ai-videos/videos   one video: { template_id, contact_id? | phone?, name, offer?, send? }
 *      (a test video for yourself: phone = your own number, send = true)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video')
  if (!ctx) return
  const { db, userId, actorId, records } = ctx
  const q = req.query as Record<string, string>
  try {
    if (req.method === 'GET') {
      let query = applyAccess(db.from('ai_videos').select(branchContact('id, campaign_id, template_id, contact_id, phone, customer_name, provider, ai_generated, status, error, size_bytes, views, plays, cta_clicks, first_viewed_at, sent_at, created_at, view_token', records))
        .eq('user_id', userId), records, 'video').order('created_at', { ascending: false }).limit(61)
      if (q.campaign_id && /^[0-9a-f-]{36}$/i.test(q.campaign_id)) query = query.eq('campaign_id', q.campaign_id)
      if (q.status && STATUSES.includes(q.status)) query = query.eq('status', q.status)
      if (q.before && !Number.isNaN(Date.parse(q.before))) query = query.lt('created_at', new Date(q.before).toISOString())
      const rows = (check(await query) || []) as any[]
      const page = rows.slice(0, 60)
      return res.status(200).json({ videos: page, next_before: rows.length > 60 ? page[page.length - 1].created_at : null })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    const t = check(await db.from('ai_video_templates').select('*').eq('id', String(b.template_id || '')).eq('user_id', userId).maybeSingle()) as TemplateRow | null
    if (!t) return res.status(400).json({ error: 'Template not found', code: 'invalid_field', field: 'template_id' })
    if (t.kind === 'overlay' && !t.base_video_path) return res.status(409).json({ error: 'Upload the template’s base video first', code: 'template_incomplete' })
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
    let contactId: string | null = null
    let phone: string | null = null
    if (typeof b.contact_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.contact_id)) {
      const { data: c } = await db.from('contacts').select('id, phone, name').eq('id', b.contact_id).eq('user_id', userId).maybeSingle()
      if (!c || !(await recordVisible(records, 'contact', c.id))) return res.status(400).json({ error: 'Contact not found', code: 'invalid_field', field: 'contact_id' })
      contactId = c.id; phone = c.phone
    } else if (b.phone) {
      const e = toE164(b.phone)
      if (!e) return res.status(400).json({ error: 'Invalid phone number', code: 'invalid_field', field: 'phone' })
      phone = e.slice(1)
      contactId = await findOrCreateContact(db, userId, phone, name || null, null, { ...newContactFields(records), source: 'manual' })
      if (contactId && !(await recordVisible(records, 'contact', contactId))) return res.status(400).json(CUSTOMER_NOT_OPEN)
    }
    if (!name && !contactId) return res.status(400).json({ error: 'A name is required', code: 'invalid_field', field: 'name' })
    const r = await createVideos(db, userId, actorId, t, [{ contact_id: contactId, phone, name: name || null }], { offer: typeof b.offer === 'string' ? b.offer : null, sendRequested: b.send === true })
    if (!r.created.length) return res.status(403).json({ error: 'This month’s video quota is used up', code: 'quota_reached' })
    return res.status(201).json({ video: r.created[0] })
  } catch (e) { return sendError(res, e) }
}
