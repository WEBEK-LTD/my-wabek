import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitByKey, getClientIp } from '@/lib/middleware'
import { signedVideoUrl } from '@/lib/voice-video/video/storage'

/**
 * Public landing page data of a personalised video (no login).
 * GET  /api/v/{token}                  video URL (signed, 2 h), first name, label, CTA
 * POST /api/v/{token} { kind: open|play|cta }   view tracking (rate-limited per IP)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const token = String(req.query.token || '')
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return res.status(404).json({ error: 'Not found' })
  const db = supabaseAdmin()
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  try {
    if (req.method === 'POST') {
      const kind = String((req.body || {}).kind || '')
      if (!['open', 'play', 'cta'].includes(kind)) return res.status(400).json({ error: 'bad kind' })
      if (!(await rateLimitByKey(res, `vv-view:${getClientIp(req)}:${token}:${kind}`, { maxRequests: 3, windowMs: 10 * 60_000 }))) return
      await db.rpc('ai_video_track', { p_token: token, p_kind: kind })
      return res.status(204).end()
    }
    if (req.method !== 'GET') return res.status(405).end()
    const { data: v } = await db.from('ai_videos').select('id, user_id, template_id, customer_name, status, storage_path, ai_generated').eq('view_token', token).maybeSingle()
    if (!v || !['ready', 'sending', 'sent'].includes(v.status) || !v.storage_path) return res.status(404).json({ error: 'Not found' })
    const [{ data: t }, { data: owner }] = await Promise.all([
      v.template_id ? db.from('ai_video_templates').select('language, cta_label, cta_url').eq('id', v.template_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from('users').select('name').eq('id', v.user_id).maybeSingle(),
    ])
    const url = await signedVideoUrl(v.storage_path, 2 * 3600)
    if (!url) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({
      url, ai_generated: !!v.ai_generated, first_name: String(v.customer_name || '').trim().split(/\s+/)[0] || null,
      business: (owner as { name?: string } | null)?.name || null, language: (t as { language?: string } | null)?.language || 'en',
      cta: (t as { cta_label?: string | null; cta_url?: string | null } | null)?.cta_url ? { label: (t as any).cta_label, url: (t as any).cta_url } : null,
    })
  } catch (e) {
    console.error('[ai-videos] landing failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Something went wrong' })
  }
}
