import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth, videoOut } from '@/lib/voice-video/api-v1'
import { check, findOrCreateContact, sendError, VvError } from '@/lib/voice-video/server'
import { createVideos, landingUrl, type TemplateRow } from '@/lib/voice-video/video/jobs'
import { toE164 } from '@/lib/voice-video/voice/rules'
import { applyAccess, branchContact, newContactFields } from '@/lib/governance/scope'
import { refuseParams } from '@/lib/api-params'
import { isUuid } from '@/lib/crm/logic'

/**
 * GET  /api/v1/ai-videos?campaign_id=&status=&limit=
 * POST /api/v1/ai-videos  { template_id, phone, name, offer?, send? }  → one personalised video (async: poll GET /{id})
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res, 'video')
  if (!ctx) return
  const { db, userId, records } = ctx
  try {
    if (req.method === 'GET') {
      const q = req.query as Record<string, string>
      if (refuseParams(res, q, { campaign_id: 'uuid' })) return
      let query = applyAccess(db.from('ai_videos').select(branchContact('*', records)).eq('user_id', userId), records, 'video').order('created_at', { ascending: false }).limit(Math.max(1, Math.min(200, parseInt(q.limit || '50', 10) || 50)))
      if (q.campaign_id && /^[0-9a-f-]{36}$/i.test(q.campaign_id)) query = query.eq('campaign_id', q.campaign_id)
      if (q.status && /^[a-z]{3,12}$/.test(q.status)) query = query.eq('status', q.status)
      const rows = (check(await query) || []) as unknown as Record<string, any>[]
      return res.status(200).json({ videos: rows.map(v => videoOut(v, landingUrl(v.view_token))) })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    const t = isUuid(b.template_id) ? check(await db.from('ai_video_templates').select('*').eq('id', b.template_id).eq('user_id', userId).maybeSingle()) as TemplateRow | null : null
    if (!t || t.is_archived) return res.status(400).json({ error: 'template_id not found', code: 'invalid_fields', fields: ['template_id'] })
    const phone = toE164(b.phone)
    if (!phone) return res.status(400).json({ error: 'phone must be an international number', code: 'invalid_fields', fields: ['phone'] })
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
    if (!name) return res.status(400).json({ error: 'name is required', code: 'invalid_fields', fields: ['name'] })
    const contactId = await findOrCreateContact(db, userId, phone.slice(1), name, null, { ...newContactFields(records), source: 'api' })
    const r = await createVideos(db, userId, records.memberId, t, [{ contact_id: contactId, phone: phone.slice(1), name }], { offer: typeof b.offer === 'string' ? b.offer : null, sendRequested: b.send === true })
    if (!r.created.length) return res.status(403).json({ error: 'This month’s video quota is used up', code: 'quota_reached' })
    const v = r.created[0]
    return res.status(202).json({ video: videoOut(v as unknown as Record<string, any>, landingUrl(v.view_token)) })
  } catch (e) {
    if (e instanceof VvError && e.code === 'video_disabled') return res.status(409).json({ error: e.message, code: e.code })
    return sendError(res, e)
  }
}
