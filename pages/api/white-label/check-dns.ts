import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import dns from 'dns'
import { promisify } from 'util'
import { dnsTarget } from '@/lib/white-label-domain'

const resolveCname = promisify(dns.resolveCname)
const resolve4 = promisify(dns.resolve4)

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

  try {
    // Try CNAME lookup
    const cnames = await resolveCname(clean)
    const target = dnsTarget()
    const appHost = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/^https?:\/\//, '').split('/')[0].toLowerCase()
    const pointsToUs = cnames.some(raw => {
      const c = raw.toLowerCase().replace(/\.$/, '')
      return c === target || (!!appHost && c === appHost)
    })
    if (pointsToUs) {
      return res.status(200).json({ status: 'ok', cname: cnames[0] })
    }
    return res.status(200).json({ status: 'pending', cname: cnames[0] })
  } catch {
    // No CNAME — try A record
    try {
      await resolve4(clean)
      return res.status(200).json({ status: 'pending' })
    } catch {
      return res.status(200).json({ status: 'error' })
    }
  }
}
