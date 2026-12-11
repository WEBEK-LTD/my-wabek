// SEO Doctor daily scan — called every 10 minutes by
// netlify/functions/seo-doctor-runner.mts (x-cron-secret). Each call does one
// step of the scan in progress (about 60 pages, or the final checks); when
// none is running and the last scan is older than 20 hours, it starts one.
// New errors are emailed to the admin inbox.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { loadSeoConfig } from '@/lib/seo/server'
import { currentJob, loadDoctorState, startJob, stepJob } from '@/lib/seo/doctor/store'
import { notifyNewErrors } from '@/lib/seo/doctor/notify'

export const config = { maxDuration: 26 }

const DAY_MS = 20 * 60 * 60 * 1000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  try {
    if (!(await currentJob())) {
      const { scan } = await loadDoctorState()
      if (scan && Date.now() - Date.parse(scan.finishedAt) < DAY_MS) return res.status(200).json({ ok: true, idle: true, last: scan.finishedAt })
      const cfg = await loadSeoConfig()
      await startJob('cron', process.env.SEO_DOCTOR_ORIGIN || cfg.siteUrl)
    }
    const r = await stepJob(17000)
    let emailed = false
    if (r.scan && r.scan.trigger === 'cron') emailed = await notifyNewErrors(r.scan)
    return res.status(200).json({ ok: true, progress: r.progress, score: r.scan?.score ?? null, counts: r.scan?.counts ?? null, emailed })
  } catch (e) {
    console.error('[cron:seo-doctor] failed:', (e as Error).message)
    return res.status(500).json({ error: 'failed' })
  }
}
