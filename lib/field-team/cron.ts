// Field team — every-minute jobs (netlify/functions/field-team-runner.mts →
// POST /api/field/cron). Each step is bounded and independent.
//   1. find new and changed customer addresses, then geocode the waiting ones
//      (one by one, provider rate limits respected)
//   2. challenges: finish the ones that ended (rewards, badges, notifications),
//      announce the ones that start and a new leader of live ones (every 10 min per challenge)
//   3. housekeeping: old offline-sync op ids, expired kiosk pairing codes
import { runDiscovery, runGeocodeSweep } from './geo'
import { runChallengeJobs } from './challenges'
import type { DB } from './server'

export async function runFieldJobs(db: DB, now = new Date()): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  const start = Date.now()
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn() } catch (e) { out[name] = { error: (e as Error)?.message }; console.error(`[field cron] ${name}:`, (e as Error)?.message) }
  }
  await step('challenges', () => runChallengeJobs(db, now, start + 12_000))
  await step('addresses', () => runDiscovery(db, start + 16_000, now))
  await step('geocode', () => runGeocodeSweep(db, start + 22_000))
  if (now.getUTCMinutes() % 30 === 0) {
    await step('cleanup', async () => {
      const old = new Date(now.getTime() - 30 * 86400_000).toISOString()
      await db.from('field_sync_ops').delete().lt('created_at', old)
      await db.from('geocode_cache').delete().eq('found', false).lt('created_at', old)
      await db.from('kiosk_devices').update({ pair_code: null, pair_expires_at: null }).lt('pair_expires_at', now.toISOString())
      return { ok: true }
    })
  }
  return out
}
