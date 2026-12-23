import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runJourneyCron } from '@/lib/journeys/runner'

export const config = { maxDuration: 26 }

// POST /api/journeys/cron — every minute from netlify/functions/journeys-runner.mts.
// Due journey steps, contacts who enter a journey, waiting contacts whose goal or event happened.
// Auth: x-cron-secret header.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    return res.status(200).json(await runJourneyCron())
  } catch (e) {
    console.error('[journeys] cron failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Cron failed' })
  }
}
