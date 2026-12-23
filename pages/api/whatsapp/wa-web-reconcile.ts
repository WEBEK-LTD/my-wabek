import { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { reconcileWAWebStatuses, removeAbandonedLinks } from '@/lib/wa-web-state'
import { finishNumberRemovals } from '@/lib/number-removal'

export const config = { maxDuration: 26 }

// POST /api/whatsapp/wa-web-reconcile — cron only (x-cron-secret), every 5
// minutes from netlify/functions/campaign-runner.mts. Corrects the status of QR
// numbers, tells the owners of numbers that lost their connection, and finishes
// deleted numbers (message history, QR session). Codes nobody scanned are removed after a day.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  let removals: unknown = null
  try {
    removals = await finishNumberRemovals()
  } catch (e) {
    console.error('[wa-web-reconcile] removed numbers:', (e as Error)?.message)
  }
  try {
    const result = await reconcileWAWebStatuses()
    await removeAbandonedLinks().catch(e => console.error('[wa-web-reconcile] codes nobody scanned:', (e as Error)?.message))
    return res.status(200).json({ ok: true, ...result, removals })
  } catch (e) {
    console.error('[wa-web-reconcile] error:', (e as Error)?.message)
    return res.status(502).json({ ok: false, error: 'WA Web server unreachable', removals })
  }
}
