// A suspended marketplace app loses its access to every account that installed it: its
// API keys are refused and its webhooks wait. Nothing is deleted, so all of it works
// again once the app is approved. Light on purpose: lib/api-key-auth.ts loads it.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'

function note(what: string, error: { message?: string; code?: string }) {
  if (!isMissingDbObject(error)) console.error(`[marketplace] ${what}:`, error.message)
}

/** This API key belongs to an app that is suspended right now. */
export async function keyOfSuspendedApp(keyId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from('marketplace_installs')
    .select('id, app:app_id!inner(status)').eq('api_key_id', keyId).eq('app.status', 'suspended').limit(1)
  if (error) note('suspended app check failed', error)
  return !!data?.length
}

let cached: { ids: string[]; until: number } | null = null

/** Suspended apps, read at most once a minute: normally none, so events cost no extra query. */
async function suspendedApps(): Promise<string[]> {
  if (cached && cached.until > Date.now()) return cached.ids
  const { data, error } = await supabaseAdmin().from('marketplace_apps').select('id').eq('status', 'suspended').limit(1000)
  if (error) { note('suspended apps could not be read', error); return cached?.ids || [] }
  cached = { ids: (data || []).map(r => r.id as string), until: Date.now() + 60_000 }
  return cached.ids
}

/** For tests, and right after an admin's decision on this server. */
export function forgetSuspendedApps(): void { cached = null }

/** Ids of this account's webhooks that were registered by an app that is suspended right now. */
export async function hooksOfSuspendedApps(userId: string): Promise<Set<string>> {
  const none = new Set<string>()
  const apps = await suspendedApps()
  if (!apps.length) return none
  const db = supabaseAdmin()
  const { data: installs, error } = await db.from('marketplace_installs').select('api_key_id').eq('user_id', userId).in('app_id', apps).not('api_key_id', 'is', null)
  if (error) { note('installs of suspended apps could not be read', error); return none }
  const keys = (installs || []).map(r => r.api_key_id as string)
  if (!keys.length) return none
  const { data: hooks, error: hErr } = await db.from('zapier_hooks').select('id').eq('user_id', userId).in('api_key_id', keys)
  if (hErr) { note('webhooks of suspended apps could not be read', hErr); return none }
  return new Set((hooks || []).map(h => h.id as string))
}
