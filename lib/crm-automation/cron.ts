// Every minute (netlify/functions/crm-automation-runner.mts → POST
// /api/crm/automation/cron): within a time budget,
//   1. queued deal / contact events → lead assignment of new deals, sequence
//      stops on won / lost, automation rules (#29, #30, #32)
//   2. due sequence steps (#32)
//   3. due no-reply alerts and escalations (#31)
//   4. time triggers: deal idle, task overdue, customer did not reply (#29, #31)
//   5. every 10 min: hand on the open work of people who left the account, and
//      assign new deals that came while nobody was available (#30)
//   6. hourly: clean processed events and finished no-reply watches.
// The steps run side by side: a long queue in one does not take the time of the others.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { planCache, normalizeSettings } from './server'
import { processEvents, scanTimeTriggers } from './engine'
import { runDueSteps } from './sequences'
import { runNoReplyAlerts } from './noreply'
import { assignWaitingDeals, reassignLeavers } from './assignment'
import { selectAll } from '@/lib/reports/server'
import { perAccount } from '@/lib/take-turns'

export async function runCrmAutomationJobs(opts: { budgetMs: number; now?: Date }): Promise<Record<string, unknown>> {
  const db = supabaseAdmin()
  const until = Date.now() + opts.budgetMs
  const now = opts.now || new Date()
  const planOf = planCache()
  const out: Record<string, unknown> = {}
  const step = async (name: string, fn: () => Promise<unknown>) => {
    if (Date.now() > until - 500) return
    try { out[name] = await fn() } catch (e) {
      out[name] = { error: isMissingDbObject(e) ? 'not_migrated' : 'failed' }
      console.error(`[crm-automation] ${name} failed:`, (e as Error).message)
    }
  }

  const steps = [
    step('events', () => processEvents(db, planOf, until - 1500)),
    step('sequences', () => runDueSteps(db, planOf, until - 1500)),
    step('no_reply', () => runNoReplyAlerts(db, planOf, until - 1000)),
    step('time_triggers', () => scanTimeTriggers(db, planOf, until - 1500)),
  ]
  if (now.getUTCMinutes() % 10 === 3) {
    steps.push(step('reassign', async () => {
      const rows = await selectAll<Record<string, unknown> & { user_id: string }>(db.from('crm_automation_settings').select('*').eq('assign_enabled', true).order('user_id'))
      // Another account starts each time, so the last ones are not always the ones left out.
      const start = rows.length ? Math.floor(now.getTime() / 600_000) % rows.length : 0
      const out = { moved: 0, assigned: 0 }
      await perAccount([...rows.slice(start), ...rows.slice(0, start)], async ([row]) => {
        if (Date.now() > until - 1000) return
        try {
          const plan = await planOf(row.user_id)
          out.moved += await reassignLeavers(db, row.user_id, plan, normalizeSettings(row))
          out.assigned += await assignWaitingDeals(db, row.user_id, plan, normalizeSettings(row), until - 1000)
        } catch (e) {
          console.error('[crm-automation] hand-over failed:', (e as Error).message)
        }
      })
      return out
    }))
  }
  if (now.getUTCMinutes() === 17) {
    steps.push(step('cleanup', async () => {
      const week = new Date(Date.now() - 7 * 86400_000).toISOString()
      await db.from('crm_automation_events').delete().not('processed_at', 'is', null).lt('processed_at', week)
      await db.from('crm_noreply_watch').delete().lt('updated_at', week).not('alerted_at', 'is', null)
      return { ok: true }
    }))
  }
  await Promise.all(steps)
  return out
}
