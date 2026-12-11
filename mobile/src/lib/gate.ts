// Why a CRM screen cannot show its data: plan, team role, server not ready, gone.
// Every CRM API on the server answers these the same way (see lib/auth.ts,
// lib/crm/*, lib/commerce/access.ts, lib/crm-qw/server.ts, lib/appointments/server.ts).
import { ApiError } from './api'

export type GateKind = 'plan' | 'forbidden' | 'not_ready' | 'not_found'

const NOT_READY = ['not_migrated', 'crm_not_migrated', 'migration_required']

export function gateOf(e: unknown): GateKind | null {
  if (!(e instanceof ApiError)) return null
  if (e.status === 403) {
    if (e.code === 'member_forbidden' || e.code === 'owner_only') return 'forbidden'
    if (e.code === 'plan_feature' || e.code === 'crm_disabled' || e.data.upgrade_required === true) return 'plan'
  }
  if (e.status === 503 || (e.code && NOT_READY.includes(e.code))) return 'not_ready'
  if (e.status === 404) return 'not_found'
  return null
}

/** Body of a 403 plan answer on a write: a limit was reached (open deals, orders this month…). */
export const isPlanLimit = (e: unknown) => e instanceof ApiError && e.status === 403 && (e.code === 'plan_limit' || (e.code || '').startsWith('plan_limit_'))
