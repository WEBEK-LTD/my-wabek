import type { NextApiRequest, NextApiResponse } from 'next'
import { rateLimitAsync } from '@/lib/middleware'
import { findQuoteByToken, withLiveStatus } from '@/lib/growth/quotes'
import { loadSettings } from '@/lib/growth/settings'
import { publicBrand } from '@/lib/growth/public'
import { renderQuotePdf } from '@/lib/growth/pdf'
import { hasGrowthFeature } from '@/lib/growth/plan'

const limiter = rateLimitAsync({ maxRequests: 20, windowMs: 60 * 1000 })

// GET /api/growth/public/quote/:token/pdf — the customer's PDF download.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  const q = await findQuoteByToken(String(req.query.token || ''))
  if (!q || q.status === 'draft' || !(await hasGrowthFeature(q.user_id, 'allow_quotes'))) return res.status(404).json({ error: 'Quote not found' })
  try {
    const settings = await loadSettings(q.user_id)
    const pdf = await renderQuotePdf(withLiveStatus(q), settings, await publicBrand(q.user_id, settings))
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${q.number.replace(/[^\w.-]/g, '_')}.pdf"`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex')
    return res.status(200).send(Buffer.from(pdf))
  } catch (e) {
    console.error('[growth] public PDF failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not create the PDF' })
  }
}
