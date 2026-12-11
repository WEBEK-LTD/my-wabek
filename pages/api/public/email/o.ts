import type { NextApiRequest, NextApiResponse } from 'next'
import { verifyToken } from '@/lib/email-marketing/core'
import { recordOpen, recordSingleOpen, trackKey } from '@/lib/email-marketing/server'

// Open-tracking pixel: always answers with a 1×1 transparent GIF.
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const t = verifyToken(req.query.t, trackKey())
  if (t?.r) { try { await recordOpen(t.r) } catch (e) { console.error('[email-marketing] open:', (e as Error)?.message) } }
  else if (t?.s) { try { await recordSingleOpen(t.s) } catch (e) { console.error('[email-marketing] single open:', (e as Error)?.message) } }
  res.setHeader('Content-Type', 'image/gif')
  res.setHeader('Content-Length', String(GIF.length))
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
  res.setHeader('X-Robots-Tag', 'noindex')
  return res.status(200).end(GIF)
}
