import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey } from '@/lib/api-key-auth'
import { installationForKey, sendMktError } from '@/lib/platform-growth/marketplace/server'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60_000 })

// GET /api/v1/marketplace/installation — with the key the app received at
// install: which account, scopes and status. 404 once the account uninstalled.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { route: '/api/v1/marketplace/installation' })
  if (!auth || auth.via !== 'api_key') return res.status(401).json({ error: 'Invalid API key', code: 'invalid_api_key' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60_000 }))) return
  try {
    return res.status(200).json(await installationForKey(supabaseAdmin(), auth.userId, auth.keyId))
  } catch (e) {
    return sendMktError(res, e)
  }
}
