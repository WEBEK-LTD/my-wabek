import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { hitRateLimit } from '@/lib/middleware'
import { checkDomainDns } from '@/lib/white-label-domain'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return

  const { domain } = req.query
  if (!domain || typeof domain !== 'string') {
    return res.status(400).json({ error: 'domain required' })
  }

  const clean = domain.toLowerCase().trim().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/\.$/, '')
  if (!/^[a-z0-9.-]{3,253}$/.test(clean)) return res.status(400).json({ error: 'Invalid domain', code: 'invalid_domain' })
  if (!(await hitRateLimit(`wl-dns:${user.userId}`, 30, 10 * 60))) {
    return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
  }
  return res.status(200).json(await checkDomainDns(clean))
}
