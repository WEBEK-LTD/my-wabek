import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { verifyState } from '@/lib/security'
import { exchangeMetaCode, listMetaPages, metaErrorText } from '@/lib/channels/providers/meta'
import { savePendingPages } from '@/lib/channels/meta-pending'

// GET /api/channels/meta/callback?code=&state= (Facebook redirect). Lists the
// person's Pages and keeps them (tokens sealed) for the picker on the
// Channels page: /dashboard/channels?meta=<key>.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const st = verifyState<{ u: string; a: string }>(req.query.state)
  if (!st?.u) return res.redirect(302, '/dashboard/channels?meta_error=state')
  if (typeof req.query.error === 'string' || typeof req.query.code !== 'string') return res.redirect(302, '/dashboard/channels?meta_error=denied')
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.userId !== st.u) return res.redirect(302, '/dashboard/channels?meta_error=state')
  try {
    const token = await exchangeMetaCode(req.query.code)
    const pages = await listMetaPages(token)
    if (!pages.length) return res.redirect(302, '/dashboard/channels?meta_error=no_pages')
    const key = await savePendingPages(st.u, pages)
    return res.redirect(302, `/dashboard/channels?meta=${key}`)
  } catch (e) {
    console.error('[channels/meta] callback failed:', metaErrorText(e))
    return res.redirect(302, '/dashboard/channels?meta_error=exchange')
  }
}
