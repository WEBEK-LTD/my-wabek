// Record access — which records one person may see: their record scope (#99:
// own / team / all) and the branches they are limited to (#98).
//
//   const access = await recordAccess(user)              // dashboard session
//   const access = await apiRecordAccess(auth)           // /api/v1 (API key or session)
//   q = applyAccess(q, access, 'deal')                   // lists, counts, exports, bulk changes
//   q = applyContactAccess(q, access)                    // rows that hang on a customer (files, contracts …)
//   if (await outOfScope(user, 'deal', id))              // one record → 404
//   if (await outOfScope(user, 'contact', id))           // anything about one customer, also writing to them
//   if (await hiddenLink(access, { contact: id }))       // ids a request wants to link something to
//   const threads = await messageFilter(access, id)      // messages of one customer: threads(query)
//   if (await recipientOutOfScope(access, { phone, … })) // sending a message → 404
//
// Owners and team admins get full access without any lookup. So does everyone
// while the account has not turned record scopes on and the person is in no
// branch (the default): lists and records behave exactly as before.
// A failed lookup throws: a limited person never gets everything by accident.
// Server-side only.
import { supabaseAdmin } from '../supabase'
import type { JWTPayload } from '../auth'
import type { ApiKeyAuth } from '../api-key-auth'
import { agencyPermissions, effectivePermissions, levelAllows } from '../team-permissions'
import { applyBranch, branchScope } from '../crm-branches/scope'
import { getAllowedInstances } from '../inbox-access'
import { isMissingDbObject } from '../db-compat'
import { loadGov } from './settings'
import {
  ALL_SCOPE, SCOPE_COLUMNS, isScopeLevel, resolveScope, rowInScope, scopeOrFilter,
  type AudienceLimit, type RecordScope, type ScopedEntity, type ScopeLevel,
} from './scope-logic'
import { workspaceAccess } from './guard'

export { ALL_SCOPE, SCOPE_COLUMNS, applyScope, rowInScope, scopeOrFilter } from './scope-logic'
export type { AudienceLimit, RecordScope, ScopedEntity } from './scope-logic'

const TTL_MS = 30_000
const cache = new Map<string, { v: RecordScope; exp: number }>()

/** Scope of one person in an account ("all" before migration 240). Throws when it cannot be read. */
export async function scopeForMember(ownerId: string, memberId: string, memberRole: 'admin' | 'agent' | 'viewer' | null): Promise<RecordScope> {
  if (!memberId || memberId === ownerId || memberRole === 'admin') return ALL_SCOPE
  const { effective: s, ok } = await loadGov(ownerId)
  if (!ok) throw new Error('Record access could not be checked')
  if (!s.record_scopes_enabled) return ALL_SCOPE
  const key = `${ownerId}:${memberId}:${memberRole || ''}`
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.exp > now) return hit.v
  const db = supabaseAdmin()
  const [own, teams] = await Promise.all([
    db.from('governance_member_scopes').select('scope').eq('user_id', ownerId).eq('member_id', memberId).maybeSingle(),
    db.from('governance_teams').select('id, lead_id, governance_team_members(member_id)').eq('user_id', ownerId),
  ])
  const failed = own.error || teams.error
  if (failed) {
    if (isMissingDbObject(failed)) return ALL_SCOPE
    throw new Error(`Record access could not be checked: ${failed.message}`)
  }
  const explicit = isScopeLevel((own.data as { scope?: string } | null)?.scope) ? (own.data as { scope: ScopeLevel }).scope : null
  const v = resolveScope({
    enabled: true,
    isOwner: false,
    memberRole,
    memberId,
    explicit,
    defaults: { agent: s.default_scope_agent, viewer: s.default_scope_viewer },
    teams: ((teams.data || []) as { lead_id: string | null; governance_team_members: { member_id: string }[] | null }[])
      .map(t => ({ lead_id: t.lead_id, member_ids: (t.governance_team_members || []).map(m => m.member_id) })),
  })
  cache.set(key, { v, exp: now + TTL_MS })
  if (cache.size > 5000) cache.forEach((x, k) => { if (x.exp <= now) cache.delete(k) })
  return v
}

type Person = Pick<JWTPayload, 'userId' | 'actualUserId' | 'memberRole' | 'memberPermissions'>
type ApiCaller = Pick<ApiKeyAuth, 'userId' | 'via' | 'actualUserId' | 'memberRole' | 'memberPermissions' | 'createdBy'>

/** Scope of a dashboard caller (requireAuth / requireMemberAccess payload). */
export async function recordScopeFor(user: Pick<Person, 'userId' | 'actualUserId' | 'memberRole'>): Promise<RecordScope> {
  if (!user.actualUserId || user.actualUserId === user.userId) return ALL_SCOPE
  return scopeForMember(user.userId, user.actualUserId, user.memberRole || 'viewer')
}

/** A person of the account who is not signed in here (the creator of an API key, a report subscriber). */
async function personById(ownerId: string, id: string): Promise<Person> {
  if (id === ownerId) return { userId: ownerId }
  // select('*'): `permissions` only exists after migration 037.
  const { data, error } = await supabaseAdmin().from('team_members').select('*')
    .eq('owner_id', ownerId).eq('user_id', id).eq('status', 'active').limit(1)
  if (error) throw new Error(`Record access could not be checked: ${error.message}`)
  const m = data?.[0] as { role?: string; permissions?: unknown } | undefined
  if (!m) {
    // Not on the team: an agency the client lets into the account keeps the role it was given.
    const link = await workspaceAccess(id, ownerId)
    if (link) return { userId: ownerId, actualUserId: id, memberRole: link.role, memberPermissions: agencyPermissions(link.role, link.permissions) }
  }
  const role = m?.role === 'admin' || m?.role === 'agent' ? m.role : 'viewer'
  return { userId: ownerId, actualUserId: id, memberRole: role, memberPermissions: effectivePermissions(role, m?.permissions) }
}

/** What one person may see in an account. */
export interface RecordAccess {
  ownerId: string
  /** The team member; null = the account owner. */
  memberId: string | null
  scope: RecordScope
  /** The branches the person is limited to; null = every branch. */
  branches: string[] | null
  /** Any limit at all. False = the queries stay exactly as they are. */
  limited: boolean
  /** The person may open the inbox (conversations nobody has yet are theirs to pick up). */
  inbox: boolean
}

/** For code without a person behind it (automations, webhooks). */
export const FULL_ACCESS: RecordAccess = { ownerId: '', memberId: null, scope: ALL_SCOPE, branches: null, limited: false, inbox: true }

export async function recordAccess(user: Person): Promise<RecordAccess> {
  const [scope, branches] = await Promise.all([recordScopeFor(user), branchScope(supabaseAdmin(), user.userId, user)])
  return {
    ownerId: user.userId,
    memberId: user.actualUserId && user.actualUserId !== user.userId ? user.actualUserId : null,
    scope, branches,
    limited: scope.mode !== 'all' || !!branches,
    inbox: levelAllows((user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)).inbox, 'view'),
  }
}

export const recordAccessById = async (ownerId: string, id: string): Promise<RecordAccess> => recordAccess(await personById(ownerId, id))

/**
 * Same for /api/v1 callers: a dashboard session → its member; an API key
 * created by a team member (api_keys.created_by, migration 048) → that member
 * ("member-scoped key"); the owner's keys → the owner.
 */
export async function apiRecordAccess(auth: ApiCaller): Promise<RecordAccess> {
  return auth.via === 'jwt' ? recordAccess(auth) : recordAccessById(auth.userId, (auth.via === 'api_key' && auth.createdBy) || auth.userId)
}

/** Drops cached scopes of an account (after teams / scopes change). */
export function forgetScopes(ownerId: string) {
  cache.forEach((_, k) => { if (k.startsWith(ownerId + ':')) cache.delete(k) })
}

// `branch`: 'own' = the row has its own branch_id, 'contact' = it follows its customer's branch.
const TABLES: Record<ScopedEntity, { table: string; owner: string; branch: 'own' | 'contact' | null }> = {
  deal: { table: 'crm_deals', owner: 'user_id', branch: 'own' },
  contact: { table: 'contacts', owner: 'user_id', branch: 'own' },
  task: { table: 'crm_tasks', owner: 'user_id', branch: null },
  ticket: { table: 'helpdesk_tickets', owner: 'user_id', branch: 'contact' },
  order: { table: 'commerce_orders', owner: 'user_id', branch: 'own' },
  appointment: { table: 'appointments', owner: 'user_id', branch: 'own' },
  conversation: { table: 'conversation_assignments', owner: 'owner_id', branch: 'contact' },
  quote: { table: 'quotes', owner: 'user_id', branch: 'own' },
  contract: { table: 'contracts', owner: 'user_id', branch: 'contact' },
  survey: { table: 'helpdesk_surveys', owner: 'user_id', branch: 'contact' },
  video: { table: 'ai_videos', owner: 'user_id', branch: 'contact' },
}
const NO_ID = '00000000-0000-0000-0000-000000000000'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/* ── Lists, counts, exports, bulk changes ─────────────────────────────────── */

/**
 * Limits a query to the rows the person may see. Tickets, conversations and
 * the other rows without a branch of their own follow their customer's branch:
 * with `access.branches` the select needs that customer as an inner join named
 * `contact` (`branchContact`). Conversations nobody has taken yet stay visible,
 * so they can be picked up.
 * `embed`: the records are not the query's own rows but embedded in it under
 * this name. The rows stay and a hidden record comes back empty or uncounted;
 * embedded as an inner join, its row is left out.
 */
export function applyAccess<Q>(query: Q, access: RecordAccess, entity: ScopedEntity, contact = 'contacts', embed?: string): Q {
  let q = query as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const or = scopeOrFilter(access.scope, SCOPE_COLUMNS[entity])
  if (or) q = q.or(entity === 'conversation' ? `${or},assigned_to.is.null` : or, embed ? { referencedTable: embed } : undefined)
  const { branch } = TABLES[entity]
  return branch ? applyBranch(q, access.branches, null, branch === 'own' ? `${embed ? `${embed}.` : ''}branch_id` : `${contact}.branch_id`) : q
}

/**
 * Limits rows that hang on a customer (files, warranties, calls …) to the
 * customers in the person's own lists. For a limited person the select needs
 * the customer as an inner join named `contact` (`innerContact` adds it); rows
 * without a customer belong to nobody and are left out. `branch`: the rows' own
 * branch column, when they have one.
 */
export function applyContactAccess<Q>(query: Q, access: RecordAccess, contact = 'contacts', branch = `${contact}.branch_id`): Q {
  let q = query as any // eslint-disable-line @typescript-eslint/no-explicit-any
  if (access.scope.mode !== 'all') q = q.in(`${contact}.owner_id`, access.scope.memberIds.length ? access.scope.memberIds : [NO_ID])
  return applyBranch(q, access.branches, null, branch)
}

/** The select `applyContactAccess` needs: its customer embed ("contact:contacts(id, name)") as an inner join, or an added one (`contacts`). Unchanged for everybody else. */
export const innerContact = (select: string, access: RecordAccess): string =>
  !access.limited ? select : /\bcontacts\(/.test(select) ? select.replace(/\bcontacts\(/, 'contacts!inner(') : `${select}, contacts!inner(id)`

/** The select `applyAccess` needs for rows that follow their customer's branch. */
export const branchContact = (select: string, access: RecordAccess): string => (access.branches ? innerContact(select, access) : select)

/** The rule of `applyAccess` for a loaded row of a table with its own branch_id. */
export const rowInAccess = (access: RecordAccess, entity: ScopedEntity, row: Record<string, unknown>): boolean =>
  rowInScope(access.scope, row, SCOPE_COLUMNS[entity]) && (!access.branches || access.branches.includes(String(row.branch_id)))

/** Whether somebody of the team is in the person's record scope (their numbers in reports). */
export const inScope = (access: RecordAccess, id: string | null | undefined): boolean =>
  access.scope.mode === 'all' || (!!id && access.scope.memberIds.includes(id))

/** Columns of a customer a limited person adds: without them the new customer would be missing from their own lists. */
export const newContactFields = (access: RecordAccess): { owner_id?: string; branch_id?: string } => ({
  ...(access.scope.mode !== 'all' && access.memberId ? { owner_id: access.memberId } : {}),
  ...(access.branches ? { branch_id: access.branches[0] } : {}),
})

/* ── Campaign audiences ───────────────────────────────────────────────────── */

export const applyAudienceLimit = <Q>(query: Q, limit: AudienceLimit | null | undefined): Q =>
  (limit ? applyAccess(query, { ...FULL_ACCESS, ...limit }, 'contact') : query)

/** Whether an audience only holds customers the person may see (also before they send or change a campaign). */
export function audienceInAccess(access: RecordAccess, limit: AudienceLimit | null | undefined): boolean {
  if (!access.limited) return true
  if (!limit) return false
  const { scope, branches } = limit
  return (access.scope.mode === 'all' || (scope.mode !== 'all' && scope.memberIds.every(id => inScope(access, id))))
    && (!access.branches || !!branches?.every(b => access.branches!.includes(b)))
}

/** The audience a person chooses: limited to their own customers unless it already is. */
export const ownAudience = <T extends { limit?: AudienceLimit }>(access: RecordAccess, audience: T): T =>
  (audienceInAccess(access, audience.limit) ? audience : { ...audience, limit: { scope: access.scope, branches: access.branches } })

/* ── One record ───────────────────────────────────────────────────────────── */

/**
 * Whether the person may open the record `id` (one small lookup, only for
 * limited people). A record that does not exist → true, so the caller's own
 * "not found" handling answers. No id (a call or file without a customer) →
 * it belongs to nobody, so not for a limited person.
 */
export async function recordVisible(access: RecordAccess, entity: ScopedEntity, id: string | null | undefined): Promise<boolean> {
  if (!access.limited) return true
  if (!id) return false
  if (entity === 'contact') {
    const c = (await customers(access, [id])).get(id)
    return !c || c.open
  }
  const t = TABLES[entity]
  const cols = SCOPE_COLUMNS[entity]
  const branch = access.branches && (t.branch === 'own' ? 'branch_id' : t.branch && 'contacts(branch_id)')
  const { data, error } = await supabaseAdmin().from(t.table).select([...cols, ...(branch ? [branch] : [])].join(', '))
    .eq(t.owner, access.ownerId).eq('id', id).maybeSingle()
  if (error) return false
  if (!data) return true
  const row = data as unknown as Record<string, unknown> & { contacts?: { branch_id: string | null } | null }
  if (branch && !access.branches!.includes(String(t.branch === 'own' ? row.branch_id : row.contacts?.branch_id))) {
    // A ticket or contract without a customer has no branch: only the people on it may open it.
    return t.branch === 'contact' && !row.contacts && cols.some(c => row[c] === access.memberId)
  }
  return entity === 'conversation' ? conversationOpen(access, row) : rowInScope(access.scope, row, cols)
}

// Cash-on-delivery orders come from the store, not from a person: they belong to
// whoever has their customer, and to the branch of the order itself.
export const codSelect = (select: string, access: RecordAccess): string => (access.scope.mode === 'all' ? select : innerContact(select, access))
export const applyCodAccess = <Q>(query: Q, access: RecordAccess): Q => applyContactAccess(query, access, 'contacts', 'branch_id')
export async function codOrderVisible(access: RecordAccess, order: { contact_id?: string | null; branch_id?: string | null }): Promise<boolean> {
  if (access.branches && !access.branches.includes(String(order.branch_id))) return false
  return access.scope.mode === 'all' || recordVisible({ ...access, branches: null }, 'contact', order.contact_id)
}

/** Those of `ids` that are in the person's own lists, for actions on several records at once. */
export async function idsInAccess(access: RecordAccess, entity: ScopedEntity | 'cod_order', ids: string[]): Promise<string[]> {
  if (!access.limited) return ids
  const db = supabaseAdmin()
  const found = new Set<string>()
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200)
    const { data, error } = await (entity === 'cod_order'
      ? applyCodAccess(db.from('crm_orders').select(codSelect('id', access)).eq('user_id', access.ownerId).in('id', part), access)
      : applyAccess(db.from(TABLES[entity].table).select(TABLES[entity].branch === 'contact' ? branchContact('id', access) : 'id').eq(TABLES[entity].owner, access.ownerId).in('id', part), access, entity))
    if (error) throw new Error(`Record access could not be checked: ${error.message}`)
    for (const r of (data || []) as unknown as { id: string }[]) found.add(r.id)
  }
  return ids.filter(id => found.has(id))
}

/**
 * Those of these rows (points accounts, referral codes …) whose customer is in
 * the person's own lists. Rows without a contact id are matched by phone; a
 * phone that is no customer belongs to nobody, so not to a limited person.
 */
export async function customerRowsInAccess<T extends { contact_id?: string | null; phone?: string | null }>(access: RecordAccess, rows: T[]): Promise<T[]> {
  if (!access.limited || !rows.length) return rows
  const digits = (p: string | null | undefined) => String(p || '').replace(/\D/g, '')
  const byPhone = new Map<string, string>()
  const phones = Array.from(new Set(rows.filter(r => !r.contact_id).map(r => digits(r.phone)).filter(Boolean)))
  for (let i = 0; i < phones.length; i += 200) {
    const { data, error } = await supabaseAdmin().from('contacts').select('id, phone').eq('user_id', access.ownerId).in('phone', phones.slice(i, i + 200).flatMap(p => [p, `+${p}`]))
    if (error) throw new Error(`Record access could not be checked: ${error.message}`)
    for (const c of data || []) byPhone.set(digits(c.phone as string), c.id as string)
  }
  const idOf = (r: T) => r.contact_id || byPhone.get(digits(r.phone)) || ''
  const open = new Set(await idsInAccess(access, 'contact', Array.from(new Set(rows.map(idOf).filter(Boolean)))))
  return rows.filter(r => open.has(idOf(r)))
}

/** The first record of `links` (type → id) the person may not see, or null. For ids a request wants to link something to. */
export async function hiddenLink(access: RecordAccess, links: Partial<Record<ScopedEntity, string | null>>): Promise<ScopedEntity | null> {
  if (!access.limited) return null
  for (const [entity, id] of Object.entries(links) as [ScopedEntity, string | null | undefined][]) {
    if (id && !(await recordVisible(access, entity, id))) return entity
  }
  return null
}

export const OUT_OF_SCOPE = { error: 'Not found', code: 'not_found' } as const
/** 400 for adding something to a customer who is not open to the person (text: locales/dashboard/api-errors.ts). */
export const CUSTOMER_NOT_OPEN = { error: 'This customer is not in the records you can see', code: 'customer_not_open' } as const
/** 403 for sending or changing a campaign that also goes to customers of others. */
export const AUDIENCE_NOT_OPEN = { error: 'This campaign also goes to customers you cannot see', code: 'audience_not_open' } as const

/**
 * One-line guard for detail endpoints: true when the record exists but the
 * person may not see it (answer 404, as if it did not exist).
 */
export async function outOfScope(user: Person, entity: ScopedEntity, id: string | null | undefined): Promise<boolean> {
  return !(await recordVisible(await recordAccess(user), entity, id))
}

/** Same for /api/v1 callers (API key or session). */
export async function apiOutOfScope(auth: ApiCaller, entity: ScopedEntity, id: string | null | undefined): Promise<boolean> {
  return !(await recordVisible(await apiRecordAccess(auth), entity, id))
}

/* ── Customers and their conversations ────────────────────────────────────── */

// One thread = one customer on one number or connected channel; its
// conversation row says who has it.
interface Thread { instance_id?: string | null; channel_account_id?: string | null }
const threadKey = (t: Thread) => (t.channel_account_id ? `c.${t.channel_account_id}` : t.instance_id ? `n.${t.instance_id}` : '')

interface CustomerAccess {
  /** The customer's record (page, notes, files, new messages …) is open to the person. */
  open: boolean
  /** Threads that have a conversation → may the person read it. The others follow `open`. */
  threads: Map<string, boolean>
}

const conversationOpen = (access: RecordAccess, row: Record<string, unknown>) =>
  !row.assigned_to || rowInScope(access.scope, row, SCOPE_COLUMNS.conversation)

/**
 * What a limited person may see of these customers. A customer's record is open
 * to the person it belongs to and to whoever has one of its conversations; a
 * customer that belongs to nobody is open while a conversation with them waits
 * in an inbox the person may use. The branch always has to fit.
 */
async function customers(access: RecordAccess, wanted: string[]): Promise<Map<string, CustomerAccess>> {
  const db = supabaseAdmin()
  const ids = wanted.filter(id => UUID.test(id))
  const out = new Map<string, CustomerAccess>()
  const numbers = access.memberId ? await getAllowedInstances(db, access.memberId, access.ownerId) : null
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100)
    const [contacts, convs] = await Promise.all([
      db.from('contacts').select('id, owner_id, branch_id').eq('user_id', access.ownerId).in('id', part),
      db.from('conversation_assignments').select('contact_id, assigned_to, instance_id, channel_account_id').eq('owner_id', access.ownerId).in('contact_id', part).limit(1000),
    ])
    const failed = contacts.error || convs.error
    if (failed) throw new Error(`Record access could not be checked: ${failed.message}`)
    for (const c of (contacts.data || []) as { id: string; owner_id: string | null; branch_id: string | null }[]) {
      const threads = new Map<string, boolean>()
      if (access.branches && !access.branches.includes(String(c.branch_id))) { out.set(c.id, { open: false, threads }); continue }
      let open = rowInScope(access.scope, c, SCOPE_COLUMNS.contact)
      for (const v of (convs.data || []) as (Thread & { contact_id: string; assigned_to: string | null })[]) {
        if (v.contact_id !== c.id) continue
        const readable = conversationOpen(access, { ...v })
        threads.set(threadKey(v), readable || !!threads.get(threadKey(v)))
        const waiting = !v.assigned_to && !c.owner_id && access.inbox && (!numbers || numbers.includes(String(v.instance_id)))
        if (readable && (v.assigned_to || waiting)) open = true
      }
      out.set(c.id, { open, threads })
    }
  }
  return out
}

const threadOpen = (c: CustomerAccess | undefined, t: Thread) => !!c && (c.threads.get(threadKey(t)) ?? c.open)

/**
 * Guard for writing to somebody (404): true when they are a customer whose
 * conversation on this number or channel is not open to the person. Pass the
 * phone number too where the message goes to it. Somebody who is not a customer
 * yet may always be written to.
 */
export async function recipientOutOfScope(access: RecordAccess, to: Thread & { contactId?: string | null; phone?: unknown }): Promise<boolean> {
  if (!access.limited) return false
  const ids = new Set<string>(to.contactId ? [to.contactId] : [])
  const digits = String(to.phone || '').replace(/\D/g, '')
  if (digits) {
    const { data, error } = await supabaseAdmin().from('contacts').select('id').eq('user_id', access.ownerId).in('phone', [String(to.phone), digits, `+${digits}`]).limit(10)
    if (error) throw new Error(`Record access could not be checked: ${error.message}`)
    for (const c of data || []) ids.add(c.id as string)
  }
  if (!ids.size) return false
  return Array.from((await customers(access, Array.from(ids))).values()).some(c => !threadOpen(c, to))
}

/** Rows of many customers at once (messages, unread counts …): only those of threads the person may read, rows without a thread when the customer is open to them. */
export async function threadRowsInScope<T extends Thread & { contact_id?: string | null }>(access: RecordAccess, rows: T[]): Promise<T[]> {
  if (!access.limited || !rows.length) return rows
  const found = await customers(access, Array.from(new Set(rows.map(r => r.contact_id).filter((x): x is string => !!x))))
  return rows.filter(r => r.contact_id && threadOpen(found.get(r.contact_id), r))
}

/** Those of these messages whose thread the person may read. */
export async function readableMessages(access: RecordAccess, ids: string[]): Promise<string[]> {
  if (!access.limited || !ids.length) return ids
  const rows: (Thread & { id: string; contact_id: string | null })[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabaseAdmin().from('messages').select('id, contact_id, instance_id, channel_account_id').eq('user_id', access.ownerId).in('id', ids.slice(i, i + 200))
    if (error) throw new Error(`Record access could not be checked: ${error.message}`)
    rows.push(...(data || []))
  }
  return (await threadRowsInScope(access, rows)).map(r => r.id)
}

/**
 * Filter for `messages` queries of one customer, leaving out the threads the
 * person may not read. null = none of them is open to the person (404).
 */
export type MessageFilter = <Q>(query: Q) => Q
export async function messageFilter(access: RecordAccess, contactId: string): Promise<MessageFilter | null> {
  const c = access.limited ? (await customers(access, [contactId])).get(contactId) : undefined
  if (!c) return q => q
  const list = (prefix: string, open: boolean) => Array.from(c.threads).filter(([k, v]) => v === open && k.startsWith(prefix)).map(([k]) => k.slice(2)).join(',')
  // Several or() conditions on one query are ANDed.
  let ors: string[]
  if (c.open) {
    ors = [
      list('n.', false) && `instance_id.is.null,instance_id.not.in.(${list('n.', false)})`,
      list('c.', false) && `channel_account_id.is.null,channel_account_id.not.in.(${list('c.', false)})`,
      c.threads.get('') === false ? 'instance_id.not.is.null,channel_account_id.not.is.null' : '',
    ].filter(Boolean)
  } else {
    const only = [
      list('n.', true) && `instance_id.in.(${list('n.', true)})`,
      list('c.', true) && `channel_account_id.in.(${list('c.', true)})`,
      c.threads.get('') ? 'and(instance_id.is.null,channel_account_id.is.null)' : '',
    ].filter(Boolean)
    if (!only.length) return null
    ors = [only.join(',')]
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return <Q>(query: Q) => ors.reduce((q: any, f) => q.or(f), query) as Q
}

/* ── Telling the team about something ─────────────────────────────────────── */

/** Whether anybody in the account may be limited at all (record scopes on, or people in branches). */
export async function limitsInUse(ownerId: string): Promise<boolean> {
  const [gov, people] = await Promise.all([
    loadGov(ownerId),
    supabaseAdmin().from('crm_branch_members').select('member_id').eq('user_id', ownerId).limit(1),
  ])
  if (people.error && !isMissingDbObject(people.error)) throw new Error(`Branches could not be checked: ${people.error.message}`)
  return !gov.ok || gov.effective.record_scopes_enabled || !!people.data?.length
}

/**
 * For notifications about a message (`about` of teamAudience): is this
 * conversation in the person's inbox? One without a row yet is new and has
 * nobody.
 */
export function inInbox(ownerId: string, contactId: string, thread: Thread): (access: RecordAccess) => Promise<boolean> {
  const db = supabaseAdmin()
  const load = async () => {
    const convs = db.from('conversation_assignments').select('assigned_to').eq('owner_id', ownerId).eq('contact_id', contactId)
    const [conv, contact] = await Promise.all([
      (thread.channel_account_id ? convs.eq('channel_account_id', thread.channel_account_id) : convs.eq('instance_id', thread.instance_id || NO_ID)).limit(1),
      db.from('contacts').select('branch_id').eq('id', contactId).maybeSingle(),
    ])
    const failed = conv.error || contact.error
    if (failed) throw new Error(`Record access could not be checked: ${failed.message}`)
    return { assigned_to: conv.data?.[0]?.assigned_to, branch: String(contact.data?.branch_id) }
  }
  let loaded: ReturnType<typeof load> | undefined
  return async access => {
    const { assigned_to, branch } = await (loaded ||= load())
    return conversationOpen(access, { assigned_to }) && (!access.branches || access.branches.includes(branch))
  }
}
