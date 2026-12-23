// Every minute (netlify/functions/crm-automation-runner.mts → POST
// /api/crm/automation/cron): within a time budget,
//   1. queued deal / contact events → lead assignment of new deals, sequence
//      stops on won / lost, automation rules (#29, #30, #32)
//   2. due sequence steps (#32)
//   3. due no-reply alerts and escalations (#31)
//   4. time triggers: deal idle, task overdue, customer did not reply (#29, #31)
//   5. every 10 min: hand on the open work of people who left the account (#30)
//   6. hourly: clean processed events and finished no-reply watches.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { planCache, normalizeSettings } from './server'
import { processEvents, scanTimeTriggers } from './engine'
import { runDueSteps } from './sequences'
import { runNoReplyAlerts } from './noreply'
import { reassignLeavers } from './assignment'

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

  await step('events', () => processEvents(db, planOf, until - 2000))
  await step('sequences', () => runDueSteps(db, planOf, until - 1500))
  await step('no_reply', () => runNoReplyAlerts(db, planOf, until - 1000))
  await step('time_triggers', () => scanTimeTriggers(db, planOf, until - 800))

  if (now.getUTCMinutes() % 10 === 3) {
    await step('reassign', async () => {
      const { data } = await db.from('crm_automation_settings').select('*').eq('assign_enabled', true).eq('reassign_on_leave', true).limit(200)
      let moved = 0
      for (const row of data || []) {
        if (Date.now() > until - 500) break
        moved += await reassignLeavers(db, row.user_id as string, await planOf(row.user_id as string), normalizeSettings(row))
          .catch(e => { console.error('[crm-automation] hand-over failed:', (e as Error).message); return 0 })
      }
      return { moved }
    })
  }
  if (now.getUTCMinutes() === 17) {
    await step('cleanup', async () => {
      const week = new Date(Date.now() - 7 * 86400_000).toISOString()
      await db.from('crm_automation_events').delete().not('processed_at', 'is', null).lt('processed_at', week)
      await db.from('crm_noreply_watch').delete().lt('updated_at', week).not('alerted_at', 'is', null)
      return { ok: true }
    })
  }
  return out
}
