import type { NextApiRequest, NextApiResponse } from 'next'
import { brandingOut, requirePortalSession, sendError } from '@/lib/portal/server'
import { loadPortalData } from '@/lib/portal/data'
import { quoteLink } from '@/lib/growth/quotes'
import { govSettings } from '@/lib/governance/settings'
import { publicUrl } from '@/lib/appointments/messaging'

/** GET /api/public/portal/:slug/me — everything the signed-in customer may see (only their own rows). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  try {
    const [data, gov] = await Promise.all([loadPortalData(ctx.db, ctx.scope, ctx.portal.sections), govSettings(ctx.scope.userId)])
    return res.status(200).json({
      portal: brandingOut(ctx.portal),
      ...data,
      privacy_email: gov.dsr_contact_email || null,
      quotes: data.quotes?.map(({ token, ...q }) => ({ ...q, url: token ? quoteLink(token) : null })),
      appointments: data.appointments?.map(({ manage_token, ...a }) => ({ ...a, manage_token, manage_url: manage_token ? publicUrl(`/book/manage/${manage_token}`) : null })),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
