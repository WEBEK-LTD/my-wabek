// Lead assignment (#30) and routing rules (#33). Server-only.
//
// New / unassigned inbox conversations: routing rules first (in order; VIP,
// high value, keyword, ad source, tag need Pro — country, language and source
// are part of Starter lead assignment), then the account's default strategy.
// A person already assigned by hand is never changed (manual override wins);
// rules may still raise the conversation's priority.
//
// Deals created without an owner get one by the same default strategy (event
// queue, lib/crm-automation/engine.ts). People who leave the account (removed
// or suspended) have their open conversations and deals handed on by the cron.
//
// Only people who can do the work are chosen: conversations go to people who may
// answer in the inbox on that number, deals to people who may edit the CRM.
import { countryOfPhone } from '@/lib/number-health/countries'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { NO_NUMBER, teamAudience } from '@/lib/team-recipients'
import { activePeople } from '@/lib/team-people'
import { loadSettingsSafe, type AutomationSettings, type DB } from './server'
import type { AutomationPlan } from './plan-fields'
import {
  BASIC_MATCH_TYPES, detectLanguage, eligibleMembers, pickByLoad, pickRoundRobin, routingRuleMatches,
  type AssignStrategy, type PresenceRow, type ShiftRow, type RoutingContext, type RoutingMatchType,
} from './logic'
import { clip, notifyPerson } from './notify'

/** Conversations by their number (null: another channel, or the number was deleted); everything else is CRM work. */
export type Work = { section: 'inbox'; instanceId: string | null } | { section: 'crm' }

export interface TeamState {
  /** Everyone still in the team. */
  active: Set<string>
  /** Those of them who can do this work. */
  people: string[]
  presence: PresenceRow[]; shifts: ShiftRow[]
}

export async function loadTeamState(db: DB, ownerId: string, work: Work): Promise<TeamState> {
  const [team, pres, sh] = await Promise.all([
    teamAudience(ownerId, work.section, work.section === 'inbox' ? work.instanceId || NO_NUMBER : null, undefined, 'edit'),
    db.from('crm_member_presence').select('member_id, status, away_until').eq('user_id', ownerId),
    db.from('crm_member_shifts').select('member_id, timezone, days, is_active').eq('user_id', ownerId),
  ])
  if (!team) throw new Error('team members could not be read')
  if (pres.error && !isMissingDbObject(pres.error)) throw pres.error
  if (sh.error && !isMissingDbObject(sh.error)) throw sh.error
  return {
    active: new Set([ownerId, ...Array.from(team.active)]),
    people: [ownerId, ...Array.from(team.allowed)],
    presence: (pres.data || []) as PresenceRow[],
    shifts: (sh.data || []) as ShiftRow[],
  }
}

/** "Who takes new leads", without people who left; [] = nobody chosen, so everyone. */
export const leadPool = (settings: AutomationSettings, team: TeamState) => settings.assign_pool.filter(id => team.active.has(id))

async function loads(db: DB, ownerId: string, ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  if (!ids.length) return out
  const { data, error } = await db.rpc('crm_open_load', { p_owner: ownerId, p_members: ids })
  if (error) { console.error('[crm-automation] load query failed:', error.message); return out }
  for (const r of (data || []) as { member_id: string; open_count: number }[]) out[r.member_id] = Number(r.open_count) || 0
  return out
}

/** Pick someone from `pool` (empty = everyone) who may take work now; null when nobody can. */
export async function chooseMember(db: DB, ownerId: string, team: TeamState, p: {
  pool: string[]; strategy: AssignStrategy; cursor: string | null; respectAvailability: boolean; useShifts: boolean
}): Promise<string | null> {
  const candidates = eligibleMembers({ people: team.people, pool: p.pool, presence: team.presence, shifts: team.shifts, respectAvailability: p.respectAvailability, useShifts: p.useShifts })
  if (!candidates.length) return null
  if (p.strategy === 'load') return pickByLoad(candidates, await loads(db, ownerId, candidates), p.cursor)
  return pickRoundRobin(candidates, p.cursor)
}

async function logAssignment(db: DB, row: Record<string, unknown>) {
  const { error } = await db.from('crm_assignment_log').insert(row)
  if (error && !isMissingDbObject(error)) console.error('[crm-automation] assignment log failed:', error.message)
}

async function tellAssignee(ownerId: string, memberId: string, contactLabel: string, contactId: string | null, reason: string) {
  await notifyPerson({
    ownerId, to: memberId, channels: ['in_app', 'push'], code: 'crm_lead_assigned',
    params: { contact: clip(contactLabel, 80), reason: reason ? ` · ${clip(reason, 80)}` : '' },
    title: 'New conversation assigned to you', body: contactLabel,
    link: contactId ? `/dashboard/chat?contact=${contactId}` : '/dashboard/chat',
    push: { kind: 'lead_assigned', vars: { contact: clip(contactLabel, 80) }, extra: contactId ? { contact_id: contactId } : {} },
  })
}

interface RoutingRuleRow {
  id: string; name: string; match_type: RoutingMatchType; match_config: Record<string, unknown>; target_members: string[]
  strategy: AssignStrategy; set_priority: string | null; rr_cursor: string | null; hit_count: number
}

const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 }

/**
 * Inbound message on a conversation: routing rules + default assignment.
 * Never throws; does nothing when the plan / settings have nothing on.
 */
export async function routeConversation(p: {
  db: DB; ownerId: string; plan: AutomationPlan; settings: AutomationSettings
  conversation: { id: string; instance_id: string | null; assigned_to: string | null; priority: string | null }
  contact: { id: string; phone: string; name: string | null; tags: string[] | null; lifecycle_stage: string | null; source: string | null; variables: Record<string, unknown> | null } | null
  text: string; fromAd: boolean
}): Promise<{ assignedTo: string | null; ruleId: string | null }> {
  const { db, ownerId, plan, settings, conversation: conv } = p
  const out = { assignedTo: null as string | null, ruleId: null as string | null }
  try {
    const canBasic = plan.allow_lead_assignment
    const canAdvanced = plan.allow_routing_rules
    if (!canBasic && !canAdvanced) return out
    const unassigned = !conv.assigned_to
    const { data: rulesData, error } = await db.from('crm_routing_rules')
      .select('id, name, match_type, match_config, target_members, strategy, set_priority, rr_cursor, hit_count')
      .eq('user_id', ownerId).eq('is_active', true).order('position').limit(50)
    if (error && !isMissingDbObject(error)) throw error
    const rules = ((rulesData || []) as RoutingRuleRow[])
      .filter(r => (BASIC_MATCH_TYPES.includes(r.match_type) ? canBasic || canAdvanced : canAdvanced))
    if (!rules.length && !(unassigned && settings.assign_enabled && settings.assign_conversations && canBasic)) return out

    let loaded: TeamState | null = null
    const getTeam = async () => (loaded ||= await loadTeamState(db, ownerId, { section: 'inbox', instanceId: conv.instance_id }))
    const useShifts = plan.allow_shifts && settings.respect_shifts

    if (rules.length) {
      let openDealValue = 0
      if (p.contact && rules.some(r => r.match_type === 'high_value')) {
        const { data: deals } = await db.from('crm_deals').select('value').eq('user_id', ownerId).eq('contact_id', p.contact.id).eq('status', 'open').limit(100)
        openDealValue = (deals || []).reduce((s, d) => s + (Number(d.value) || 0), 0)
      }
      const ctx: RoutingContext = {
        text: p.text || '', contact: p.contact ? { tags: p.contact.tags || [], lifecycle_stage: p.contact.lifecycle_stage, source: p.contact.source, variables: p.contact.variables } : null,
        openDealValue, fromAd: p.fromAd, country: p.contact ? countryOfPhone(p.contact.phone)?.iso2 || null : null, language: detectLanguage(p.text),
      }
      for (const rule of rules) {
        if (!routingRuleMatches(rule, ctx)) continue
        // Priority (Pro): only ever raised.
        if (canAdvanced && rule.set_priority && (PRIORITY_RANK[rule.set_priority] ?? 1) > (PRIORITY_RANK[conv.priority || 'normal'] ?? 1)) {
          await db.from('conversation_assignments').update({ priority: rule.set_priority, updated_at: new Date().toISOString() }).eq('id', conv.id).eq('owner_id', ownerId)
        }
        await db.from('crm_routing_rules').update({ hit_count: (rule.hit_count || 0) + 1, last_hit_at: new Date().toISOString() }).eq('id', rule.id)
        if (!unassigned) return out
        const team = await getTeam()
        const targets = rule.target_members.filter(id => team.active.has(id))
        const member = targets.length ? await chooseMember(db, ownerId, team, {
          pool: targets, strategy: rule.strategy, cursor: rule.rr_cursor, respectAvailability: settings.respect_availability, useShifts,
        }) : null
        if (!member) continue // nobody of this rule can take it now: next rule / default
        const { data: upd } = await db.from('conversation_assignments').update({ assigned_to: member, updated_at: new Date().toISOString() })
          .eq('id', conv.id).eq('owner_id', ownerId).is('assigned_to', null).select('id')
        if (!upd?.length) return out // assigned meanwhile (by hand or another message)
        await db.from('crm_routing_rules').update({ rr_cursor: member }).eq('id', rule.id)
        await logAssignment(db, { user_id: ownerId, conversation_id: conv.id, contact_id: p.contact?.id || null, member_id: member, reason: 'rule', rule_id: rule.id })
        await tellAssignee(ownerId, member, p.contact ? p.contact.name || `+${p.contact.phone}` : '', p.contact?.id || null, rule.name)
        return { assignedTo: member, ruleId: rule.id }
      }
    }

    if (!unassigned || !settings.assign_enabled || !settings.assign_conversations || !canBasic) return out
    const team = await getTeam()
    const member = await chooseMember(db, ownerId, team, {
      pool: leadPool(settings, team), strategy: settings.assign_strategy, cursor: settings.rr_cursor, respectAvailability: settings.respect_availability, useShifts,
    })
    if (!member) return out
    const { data: upd } = await db.from('conversation_assignments').update({ assigned_to: member, updated_at: new Date().toISOString() })
      .eq('id', conv.id).eq('owner_id', ownerId).is('assigned_to', null).select('id')
    if (!upd?.length) return out
    await db.from('crm_automation_settings').update({ rr_cursor: member }).eq('user_id', ownerId)
    await logAssignment(db, { user_id: ownerId, conversation_id: conv.id, contact_id: p.contact?.id || null, member_id: member, reason: settings.assign_strategy })
    await tellAssignee(ownerId, member, p.contact ? p.contact.name || `+${p.contact.phone}` : '', p.contact?.id || null, '')
    return { assignedTo: member, ruleId: null }
  } catch (e) {
    if (isMissingDbObject(e)) warnMissingOnce('crm_routing_rules (migration 191)', e)
    else console.error('[crm-automation] routing failed:', (e as Error).message)
    return out
  }
}

/** A deal created without an owner (event queue): default strategy. */
export async function assignNewDeal(db: DB, ownerId: string, plan: AutomationPlan, dealId: string): Promise<string | null> {
  if (!plan.allow_lead_assignment) return null
  const settings = await loadSettingsSafe(db, ownerId)
  if (!settings.assign_enabled || !settings.assign_deals) return null
  const { data: deal } = await db.from('crm_deals').select('id, owner_member_id, contact_id, status').eq('id', dealId).eq('user_id', ownerId).maybeSingle()
  if (!deal || deal.owner_member_id || deal.status !== 'open') return null
  const team = await loadTeamState(db, ownerId, { section: 'crm' })
  const member = await chooseMember(db, ownerId, team, {
    pool: leadPool(settings, team), strategy: settings.assign_strategy, cursor: settings.rr_cursor,
    respectAvailability: settings.respect_availability, useShifts: plan.allow_shifts && settings.respect_shifts,
  })
  if (!member) return null
  const { data: upd } = await db.from('crm_deals').update({ owner_member_id: member, updated_at: new Date().toISOString() })
    .eq('id', dealId).eq('user_id', ownerId).is('owner_member_id', null).select('id')
  if (!upd?.length) return null
  await db.from('crm_deal_activities').insert({ user_id: ownerId, deal_id: dealId, actor_id: null, type: 'owner_changed', data: { from: null, to: member, auto: true } })
  await db.from('crm_automation_settings').update({ rr_cursor: member }).eq('user_id', ownerId)
  await logAssignment(db, { user_id: ownerId, deal_id: dealId, contact_id: deal.contact_id || null, member_id: member, reason: settings.assign_strategy })
  return member
}

/** New deals that nobody could take when they came (everyone away or off shift): tried again. */
export async function assignWaitingDeals(db: DB, ownerId: string, plan: AutomationPlan, settings: AutomationSettings, until: number): Promise<number> {
  if (!plan.allow_lead_assignment || !settings.assign_enabled || !settings.assign_deals) return 0
  const { data, error } = await db.rpc('crm_deals_never_assigned', { p_user: ownerId, p_limit: 40 })
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('crm_deals_never_assigned (migration 555)', error); return 0 }
    throw error
  }
  let n = 0
  for (const d of (data || []) as { deal_id: string }[]) {
    // Nobody free for this one = nobody free for the next.
    if (Date.now() > until || !(await assignNewDeal(db, ownerId, plan, d.deal_id))) break
    n++
  }
  return n
}

/**
 * Open conversations and deals of people who are no longer active in the
 * account go to someone else (default strategy), at most `limit` per pass.
 */
export async function reassignLeavers(db: DB, ownerId: string, plan: AutomationPlan, settings: AutomationSettings, limit = 40): Promise<number> {
  if (!plan.allow_lead_assignment || !settings.assign_enabled || !settings.reassign_on_leave) return 0
  const inList = `(${Array.from(await activePeople(db, ownerId)).join(',')})`
  let moved = 0
  const teams = new Map<string, TeamState>()
  const pick = async (work: Work) => {
    const key = work.section === 'inbox' ? work.instanceId || NO_NUMBER : work.section
    const team = teams.get(key) || await loadTeamState(db, ownerId, work)
    teams.set(key, team)
    return chooseMember(db, ownerId, team, {
      pool: leadPool(settings, team), strategy: settings.assign_strategy, cursor: settings.rr_cursor,
      respectAvailability: settings.respect_availability, useShifts: plan.allow_shifts && settings.respect_shifts,
    })
  }
  // More rows than `limit`: a number nobody can take over must not hold back the others.
  const { data: convs } = await db.from('conversation_assignments').select('id, assigned_to, contact_id, instance_id')
    .eq('owner_id', ownerId).in('status', ['open', 'pending']).not('assigned_to', 'is', null).not('assigned_to', 'in', inList)
    .order('updated_at', { ascending: false }).limit(500)
  for (const c of convs || []) {
    if (moved >= limit) break
    const member = await pick({ section: 'inbox', instanceId: c.instance_id })
    if (!member) continue
    const { data: upd } = await db.from('conversation_assignments').update({ assigned_to: member, updated_at: new Date().toISOString() })
      .eq('id', c.id).eq('assigned_to', c.assigned_to).select('id')
    if (!upd?.length) continue
    settings.rr_cursor = member
    moved++
    await logAssignment(db, { user_id: ownerId, conversation_id: c.id, contact_id: c.contact_id, member_id: member, from_member_id: c.assigned_to, reason: 'reassign_left' })
  }
  const { data: deals } = await db.from('crm_deals').select('id, owner_member_id, contact_id')
    .eq('user_id', ownerId).eq('status', 'open').not('owner_member_id', 'is', null).not('owner_member_id', 'in', inList).limit(limit)
  for (const d of deals || []) {
    const member = await pick({ section: 'crm' })
    if (!member) break
    const { data: upd } = await db.from('crm_deals').update({ owner_member_id: member, updated_at: new Date().toISOString() })
      .eq('id', d.id).eq('owner_member_id', d.owner_member_id).select('id')
    if (!upd?.length) continue
    settings.rr_cursor = member
    moved++
    await db.from('crm_deal_activities').insert({ user_id: ownerId, deal_id: d.id, actor_id: null, type: 'owner_changed', data: { from: d.owner_member_id, to: member, auto: true } })
    await logAssignment(db, { user_id: ownerId, deal_id: d.id, contact_id: d.contact_id, member_id: member, from_member_id: d.owner_member_id, reason: 'reassign_left' })
  }
  if (moved) await db.from('crm_automation_settings').update({ rr_cursor: settings.rr_cursor }).eq('user_id', ownerId)
  return moved
}
