// Record access scopes (#99) — the pure part, shared by the server helper
// (lib/governance/scope.ts) and unit tests. No server imports.
//
//   all  → every record of the account (default; the behaviour before #99)
//   team → records owned / assigned / created by anyone in a team the member
//          belongs to or leads (plus their own)
//   own  → only records the member owns, is assigned to or created
//
// Account owners and team admins always see everything.

export type ScopeLevel = 'all' | 'team' | 'own'
export const SCOPE_LEVELS: readonly ScopeLevel[] = ['all', 'team', 'own']

export type RecordScope =
  | { mode: 'all' }
  | { mode: 'members'; level: 'team' | 'own'; memberIds: string[] }

export const ALL_SCOPE: RecordScope = { mode: 'all' }

/** Columns that tie a record to a person, per CRM record type. */
export const SCOPE_COLUMNS = {
  deal: ['owner_member_id', 'created_by'],
  contact: ['owner_id'],
  task: ['assignee_id', 'created_by'],
  ticket: ['assignee_id', 'created_by'],
  order: ['created_by'],
  // Bookings from the public page or WhatsApp were made by nobody of the team: they belong to the person they are booked with.
  appointment: ['created_by', 'staff_member_id'],
  // crm/gaps: inbox conversations (conversation_assignments) and quotes.
  conversation: ['assigned_to'],
  quote: ['created_by'],
  contract: ['created_by'],
  // Satisfaction surveys: the agent who handled the ticket or conversation.
  survey: ['agent_id'],
  video: ['created_by'],
} as const
export type ScopedEntity = keyof typeof SCOPE_COLUMNS

export const isScopeLevel = (v: unknown): v is ScopeLevel => typeof v === 'string' && (SCOPE_LEVELS as readonly string[]).includes(v)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ScopeInput {
  enabled: boolean
  isOwner: boolean
  memberRole: 'admin' | 'agent' | 'viewer' | null
  memberId: string
  explicit: ScopeLevel | null
  defaults: { agent: ScopeLevel; viewer: ScopeLevel }
  /** Teams of the account: members and lead. */
  teams: { lead_id: string | null; member_ids: string[] }[]
}

/** Kept with a campaign audience that a limited person chose: it only reaches the customers of these people and branches, also when it is sent later. */
export interface AudienceLimit { scope: RecordScope; branches: string[] | null }

/** The limit of a stored audience as it comes back from an editor, or null. It can only make an audience smaller. */
export function cleanAudienceLimit(raw: unknown): AudienceLimit | null {
  const r = raw as { scope?: { mode?: unknown; level?: unknown; memberIds?: unknown }; branches?: unknown } | null | undefined
  const ids = (v: unknown) => (Array.isArray(v) && v.every(x => typeof x === 'string' && UUID_RE.test(x)) ? v as string[] : null)
  const members = r?.scope?.mode === 'members' ? ids(r.scope.memberIds) : null
  const branches = ids(r?.branches)
  if (!members && !branches) return null
  return { scope: members ? { mode: 'members', level: r!.scope!.level === 'team' ? 'team' : 'own', memberIds: members } : ALL_SCOPE, branches }
}

/** The level that applies to a member (explicit choice → role default). */
export function levelFor(input: Pick<ScopeInput, 'enabled' | 'isOwner' | 'memberRole' | 'explicit' | 'defaults'>): ScopeLevel {
  if (!input.enabled || input.isOwner || input.memberRole === 'admin') return 'all'
  if (input.explicit) return input.explicit
  return input.memberRole === 'agent' ? input.defaults.agent : input.defaults.viewer
}

/** Resolves the full scope (member ids) from the account's teams. */
export function resolveScope(input: ScopeInput): RecordScope {
  const level = levelFor(input)
  if (level === 'all') return ALL_SCOPE
  const ids = new Set<string>([input.memberId])
  if (level === 'team') {
    for (const t of input.teams) {
      const inTeam = t.member_ids.includes(input.memberId) || t.lead_id === input.memberId
      if (!inTeam) continue
      for (const m of t.member_ids) ids.add(m)
      if (t.lead_id) ids.add(t.lead_id)
    }
  }
  return { mode: 'members', level, memberIds: [...ids].filter(id => UUID_RE.test(id)).sort() }
}

/**
 * PostgREST `or` filter that keeps rows tied to one of the scope's members,
 * e.g. `owner_member_id.in.(a,b),created_by.in.(a,b)`. null → no filter.
 */
export function scopeOrFilter(scope: RecordScope, columns: readonly string[]): string | null {
  if (scope.mode === 'all') return null
  const ids = scope.memberIds.filter(id => UUID_RE.test(id))
  // No valid id → a filter that matches nothing.
  if (!ids.length) return `${columns[0]}.eq.00000000-0000-0000-0000-000000000000`
  const list = ids.join(',')
  return columns.map(c => `${c}.in.(${list})`).join(',')
}

/** Whether one row is visible under the scope. */
export function rowInScope(scope: RecordScope, row: Record<string, unknown> | null | undefined, columns: readonly string[]): boolean {
  if (scope.mode === 'all') return true
  if (!row) return false
  return columns.some(c => typeof row[c] === 'string' && scope.memberIds.includes(row[c] as string))
}

interface OrQuery { or(filter: string): unknown }

/** Adds the scope filter to a Supabase query builder (unchanged for "all"). */
export function applyScope<T>(query: T, scope: RecordScope | null | undefined, columns: readonly string[]): T {
  if (!scope) return query
  const f = scopeOrFilter(scope, columns)
  return f ? ((query as unknown as OrQuery).or(f) as T) : query
}
