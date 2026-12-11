import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { PUBLIC_ID_RE, PUBLIC_KEY_RE, RL, extractUtm } from '@/lib/lead-capture/core'
import { bodyOf, check, limit, publicCors, sendError, visitorHash } from '@/lib/lead-capture/server'
import { accountForKey, domainOk, pageUrlOf } from '@/lib/lead-capture/public'

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } }

const schema = z.object({
  key: z.string().regex(PUBLIC_KEY_RE),
  kind: z.enum(['button_click', 'chat_open', 'form_view']),
  url: z.string().max(2000).optional(),
  ref: z.string().max(2000).optional(),
  form: z.string().regex(PUBLIC_ID_RE).optional(),
})

/**
 * POST /api/public/site/event { key, kind: button_click|chat_open|form_view, url?, ref?, form? } → 204
 * Counts for the dashboard (with the page and its UTM details). Open CORS; sendBeacon friendly.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (publicCors(req, res, 'POST')) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const p = schema.safeParse(bodyOf(req))
  if (!p.success) return res.status(400).json({ error: 'Invalid request', code: 'invalid' })
  if (!(await limit(res, RL.eventIp(visitorHash(req))))) return
  const b = p.data
  try {
    const db = supabaseAdmin()
    const acc = await accountForKey(db, b.key)
    if (!acc) return res.status(404).json({ error: 'Unknown key', code: 'not_found' })
    const pageUrl = pageUrlOf(b.url)
    if (!domainOk(req, res, acc, pageUrl)) return
    let refId: string | null = null
    if (b.kind === 'form_view') {
      if (!b.form) return res.status(400).json({ error: 'Invalid request', code: 'invalid' })
      const f = check(await db.from('lead_forms').select('id').eq('public_id', b.form).eq('user_id', acc.embed.user_id).maybeSingle()) as { id: string } | null
      if (!f) return res.status(404).json({ error: 'Form not found', code: 'not_found' })
      refId = f.id
    }
    check(await db.from('site_embed_events').insert({
      user_id: acc.embed.user_id, kind: b.kind, page_url: pageUrl, utm: extractUtm(pageUrl, b.ref), ref_id: refId,
    }))
    return res.status(204).end()
  } catch (e) {
    return sendError(res, e)
  }
}
