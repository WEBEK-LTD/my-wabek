// Governance sweep — called hourly by netlify/functions/governance-runner.mts
// (x-cron-secret): scheduled backups, retention policies, expired recycle-bin
// copies, SSO sign-in states, message-log rows older than 90 days, other old
// rows (lib/db-upkeep.ts) and a word to the admins about jobs that stopped.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { runScheduledBackups } from '@/lib/governance/backup'
import { runRetention } from '@/lib/governance/retention'
import { purgeExpiredBin } from '@/lib/governance/recycle'
import { purgeSsoStates } from '@/lib/governance/sso'
import { purgeSendFailures } from '@/lib/message-logs/record'
import { purgeAgedRows } from '@/lib/db-upkeep'
import { reportStalledJobs } from '@/lib/job-watch'
import { remindUnansweredTickets } from '@/lib/support-reminder'
import { remindServiceStatus } from '@/lib/service-status-reminder'

export const config = { maxDuration: 26 }

async function step<T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try { return await fn() } catch (e) {
    console.error(`[cron:governance] ${name} failed:`, e)
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const now = new Date()
  const [retention, bin, , , oldRows, stalled] = await Promise.all([
    step('retention', () => runRetention(now)),
    step('recycle-bin', () => purgeExpiredBin(now)),
    step('sso-states', () => purgeSsoStates(now)),
    // Message logs: rejected sends are kept 90 days (migration 375).
    step('message-send-failures', () => purgeSendFailures()),
    step('old-rows', () => purgeAgedRows()),
    step('stalled-jobs', () => reportStalledJobs()),
    step('support-waiting', () => remindUnansweredTickets()),
    step('service-status', () => remindServiceStatus()),
  ])
  const backups = await step('backups', () => runScheduledBackups(now))
  return res.status(200).json({ ok: true, backups, retention, recycle_bin: bin, old_rows: oldRows, stalled_jobs: stalled })
}
