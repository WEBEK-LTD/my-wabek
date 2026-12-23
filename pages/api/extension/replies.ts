import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError } from '@/lib/extension/server'
import { repliesFor } from '@/lib/extension/panel'

export const config = { maxDuration: 26 }

/**
 * GET /api/extension/replies — quick replies + approved template texts.
 * The extension only puts the text into WhatsApp Web's message box; the
 * person reviews and presses send themselves.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireExtension(req, res, 'inbox', 'view')
  if (!ctx) return
  try {
    return res.status(200).json({ replies: await repliesFor(ctx) })
  } catch (e) {
    return sendError(res, e)
  }
}
