import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, idParam } from '@/lib/growth/api'
import { withLiveStatus, type QuoteRow } from '@/lib/growth/quotes'
import { loadSettings } from '@/lib/growth/settings'
import { publicBrand } from '@/lib/growth/public'
import { renderQuotePdf } from '@/lib/growth/pdf'
import { recordAccess, rowInAccess } from '@/lib/governance/scope'

// GET /api/growth/quotes/:id/pdf — branded PDF (dashboard download).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_quotes' })
  if (!ctx) return
  const id = idParam(req)
  if (!id) return res.status(400).json({ error: 'Invalid quote id' })
  try {
    const { data: row } = await supabaseAdmin().from('quotes').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (!row || !rowInAccess(await recordAccess(ctx.user), 'quote', row)) return res.status(404).json({ error: 'Quote not found' })
    const settings = await loadSettings(ctx.ownerId)
    const pdf = await renderQuotePdf(withLiveStatus(row as QuoteRow), settings, await publicBrand(ctx.ownerId, settings))
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${String(row.number).replace(/[^\w.-]/g, '_')}.pdf"`)
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).send(Buffer.from(pdf))
  } catch (e) {
    return dbFail(res, e, 'render quote PDF')
  }
}
