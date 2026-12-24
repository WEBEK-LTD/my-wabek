// Who still belongs to an account, and the settings that point at a person who
// leaves it. Server-only.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject } from './db-compat'
import { forgetScopes } from './governance/scope'

type Db = ReturnType<typeof supabaseAdmin>

/**
 * The owner and the active team members (user ids). Settings keep only these:
 * someone removed or suspended is dropped instead of blocking the save. Throws
 * when it cannot be read, so nobody is taken for a person who left.
 */
export async function activePeople(db: Db, ownerId: string): Promise<Set<string>> {
  const { data, error } = await db.from('team_members').select('user_id').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null).limit(1000)
  if (error) throw error
  return new Set([ownerId, ...(data || []).map(m => m.user_id as string)])
}

/** One person: emptied, then the setting's own fallback applies (mostly the owner). */
const ONE_PERSON = [
  ['governance_teams', 'lead_id'],
  ['crm_automation_settings', 'escalate_to'],
  ['helpdesk_settings', 'escalate_to'],
  ['helpdesk_sla_policies', 'escalate_to'],
  ['ai_agent_configs', 'handoff_assign_to'],
  ['voice_numbers', 'callback_assignee_id'],
] as const

/** Lists of people: table, key, list. */
const LISTS = [
  ['crm_automation_settings', 'user_id', 'assign_pool'],
  ['crm_routing_rules', 'id', 'target_members'],
] as const

/** Which teams and branches someone is in, and which records they may see. */
const OWN_ROWS = ['governance_team_members', 'governance_member_scopes', 'crm_branch_members'] as const

/**
 * Takes a removed member out of the account's settings. Their work stays theirs:
 * deals, tasks, tickets, conversations and commission plans keep the name. Never
 * throws: a setting that could not be cleaned must not stop the removal.
 */
export async function forgetMember(db: Db, ownerId: string, memberId: string): Promise<void> {
  const step = async (what: string, run: () => PromiseLike<{ error: unknown } | void>) => {
    try {
      const r = await run()
      if (r?.error) throw r.error
    } catch (e) {
      if (!isMissingDbObject(e as Error)) console.error(`[team] ${what} still names a removed member:`, (e as Error).message)
    }
  }
  await Promise.all([
    ...ONE_PERSON.map(([table, column]) => step(`${table}.${column}`, () =>
      db.from(table).update({ [column]: null }).eq('user_id', ownerId).eq(column, memberId))),
    ...OWN_ROWS.map(table => step(table, () => db.from(table).delete().eq('user_id', ownerId).eq('member_id', memberId))),
    ...LISTS.map(([table, key, column]) => step(`${table}.${column}`, async () => {
      const { data, error } = await db.from(table).select(`${key}, ${column}`).eq('user_id', ownerId)
      if (error) return { error }
      for (const row of (data || []) as unknown as Record<string, unknown>[]) {
        const ids = (row[column] as string[] | null) || []
        if (!ids.includes(memberId)) continue
        const r = await db.from(table).update({ [column]: ids.filter(id => id !== memberId) }).eq('user_id', ownerId).eq(key, row[key] as string)
        if (r.error) return r
      }
    })),
  ])
  forgetScopes(ownerId)
}
