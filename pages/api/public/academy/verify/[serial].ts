import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods, fail, dbFail } from '@/lib/platform-growth/http'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { verifyCertificate } from '@/lib/platform-growth/academy/server'

// GET /api/public/academy/verify/<serial> — public certificate check (no auth).
// Returns only what is printed on the certificate.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  if (!(await hitRateLimit(`academy-verify:${getClientIp(req)}`, 60, 60 * 60))) return fail(res, 429, 'rate_limited', 'Too many requests')
  try {
    const cert = await verifyCertificate(req.query.serial)
    if (!cert) return fail(res, 404, 'not_found', 'Certificate not found')
    res.setHeader('Cache-Control', 'public, max-age=60')
    return res.status(200).json({ certificate: cert })
  } catch (e) { return dbFail(res, 'academy verify', e as { message?: string }) }
}
