// CRM support desk sweep — called every 5 minutes by
// netlify/functions/crm-support-runner.mts (x-cron-secret).
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCron } from '@/lib/security'
import { sweepSla } from '@/lib/crm-support/tickets'
import { expireSurveys } from '@/lib/crm-support/surveys'
import { expireContracts } from '@/lib/crm-support/contracts'
import { runWarrantyReminders } from '@/lib/crm-support/warranties'

export const config = { maxDuration: 26 }

async function step<T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try { return await fn() } catch (e) {
    console.error(`[cron:crm-support] ${name} failed:`, e)
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!requireCron(req, res)) return
  const now = new Date()
  const [sla, surveys, contracts, reminders] = await Promise.all([
    step('sla', () => sweepSla(now)),
    step('surveys', () => expireSurveys(now)),
    step('contracts', () => expireContracts(now)),
    step('reminders', () => runWarrantyReminders(now)),
  ])
  return res.status(200).json({ ok: true, sla, surveys, contracts, reminders })
}
