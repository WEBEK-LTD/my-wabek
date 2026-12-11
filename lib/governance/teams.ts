// Teams for record access (#99): a named group of members with an optional
// lead. Members with the "team" scope see the records of their teams.
import { supabaseAdmin } from '../supabase'
import { accountPeople } from './server'
import { forgetScopes } from './scope'

export class TeamError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validates a posted team against the account's people. */
export async function cleanTeamInput(ownerId: string, b: Record<string, unknown>, partial: boolean) {
  const out: { name?: string; lead_id?: string | null; member_ids?: string[] } = {}
  if (b.name !== undefined || !partial) {
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
    if (!name) throw new TeamError(400, 'invalid_name', 'Enter a team name')
    out.name = name
  }
  const people = await accountPeople(ownerId)
  const ids = new Set(people.filter(p => p.role !== 'owner').map(p => p.id))
  if (b.lead_id !== undefined) {
    if (b.lead_id === null || b.lead_id === '') out.lead_id = null
    else if (typeof b.lead_id === 'string' && UUID.test(b.lead_id) && ids.has(b.lead_id)) out.lead_id = b.lead_id
    else throw new TeamError(400, 'invalid_lead', 'Invalid team lead')
  }
  if (b.member_ids !== undefined) {
    if (!Array.isArray(b.member_ids) || b.member_ids.length > 200) throw new TeamError(400, 'invalid_members', 'Invalid members')
    const list = [...new Set(b.member_ids.filter((x): x is string => typeof x === 'string'))]
    if (list.some(id => !ids.has(id))) throw new TeamError(400, 'invalid_members', 'Invalid members')
    out.member_ids = list
  }
  return out
}

export async function saveTeam(ownerId: string, id: string | null, input: { name?: string; lead_id?: string | null; member_ids?: string[] }) {
  const db = supabaseAdmin()
  let teamId = id
  if (!teamId) {
    const { data, error } = await db.from('governance_teams').insert({ user_id: ownerId, name: input.name, lead_id: input.lead_id ?? null }).select('id').single()
    if (error) throw error
    teamId = (data as { id: string }).id
  } else {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (input.name !== undefined) patch.name = input.name
    if (input.lead_id !== undefined) patch.lead_id = input.lead_id
    const { data, error } = await db.from('governance_teams').update(patch).eq('id', teamId).eq('user_id', ownerId).select('id')
    if (error) throw error
    if (!data?.length) throw new TeamError(404, 'not_found', 'Team not found')
  }
  if (input.member_ids) {
    const { error: dErr } = await db.from('governance_team_members').delete().eq('team_id', teamId).eq('user_id', ownerId)
    if (dErr) throw dErr
    if (input.member_ids.length) {
      const { error: iErr } = await db.from('governance_team_members').insert(input.member_ids.map(m => ({ team_id: teamId, user_id: ownerId, member_id: m })))
      if (iErr) throw iErr
    }
  }
  forgetScopes(ownerId)
  return teamId
}
