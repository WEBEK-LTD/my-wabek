import type { NextApiRequest, NextApiResponse } from 'next'
import { verifyToken } from '@/lib/email-marketing/core'
import { recordClick, recordSingleClick, trackKey } from '@/lib/email-marketing/server'
import { appBaseUrl } from '@/lib/email'

// Click tracking: the signed token names a recipient (or a single send, { s })
// and an INDEX into the campaign's (or the send's) own frozen link list, so this can never redirect anywhere else.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const t = verifyToken(req.query.t, trackKey())
  let target: string | null = null
  if (t?.r) { try { target = await recordClick(t.r, t.i) } catch (e) { console.error('[email-marketing] click:', (e as Error)?.message) } }
  else if (t?.s) { try { target = await recordSingleClick(t.s, t.i) } catch (e) { console.error('[email-marketing] single click:', (e as Error)?.message) } }
  res.writeHead(302, { Location: target || appBaseUrl() })
  return res.end()
}
