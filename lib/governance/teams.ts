// Teams for record access (#99): a named group of members with an optional
// lead. Members with the "team" scope see the records of their teams.
import { supabaseAdmin } from '../supabase'
import { activePeople } from '../team-people'
import { forgetScopes } from './scope'

export class TeamError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

/** Validates a posted team. */
export async function cleanTeamInput(ownerId: string, b: Record<string, unknown>, partial: boolean) {
  const out: { name?: string; lead_id?: string | null; member_ids?: string[] } = {}
  if (b.name !== undefined || !partial) {
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
    if (!name) throw new TeamError(400, 'invalid_name', 'Enter a team name')
    out.name = name
  }
  // People who left or are suspended are dropped: the rest of the team still saves.
  const people = await activePeople(supabaseAdmin(), ownerId)
  const isMember = (x: unknown): x is string => typeof x === 'string' && x !== ownerId && people.has(x)
  if (b.lead_id !== undefined) out.lead_id = isMember(b.lead_id) ? b.lead_id : null
  if (b.member_ids !== undefined) {
    if (!Array.isArray(b.member_ids) || b.member_ids.length > 200) throw new TeamError(400, 'invalid_members', 'Invalid members')
    out.member_ids = [...new Set(b.member_ids.filter(isMember))]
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
