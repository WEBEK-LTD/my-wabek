/**
 * POST /api/ai/reviews/run — Team → AI reviews → "Review new chats".
 * Reviews the owner's waiting chats now, without the quiet period the hourly
 * scheduler waits for. One batch per call; the page calls again while chats are
 * left that were not tried yet, and sends back `began`, the time of its first call.
 * READ-ONLY towards customers: only analyzes conversations.
 */
import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { rateLimitByKey } from '@/lib/middleware'
import { reviewNow } from '@/lib/ai-review-engine'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  if (user.actualUserId) return res.status(403).json({ error: 'Owner only' })
  if (!(await rateLimitByKey(res, `ai-reviews-run:${user.userId}`, { maxRequests: 120, windowMs: 10 * 60_000 }))) return

  try {
    const now = Date.now()
    const first = Date.parse(String(req.body?.began || ''))
    const began = first <= now ? new Date(first).toISOString() : undefined
    return res.status(200).json({ ...await reviewNow(user.userId, began), began: began || new Date(now).toISOString() })
  } catch (err) {
    console.error('[ai/reviews/run]', (err as Error)?.message)
    return res.status(500).json({ error: 'The review could not be started', code: 'server_error' })
  }
}
