// Agency mode (#105): one login managing several client workspaces.
//
// Built on today's model — every workspace stays a separate account (own
// data, numbers, plan and billing). A client links an agency by accepting its
// invitation and choosing the access level; the agency owner can then switch
// into the client's workspace from the header. Inside it they act exactly
// like a team member of the client with that role (requireAuth maps the
// session's `ws` claim, lib/auth.ts), and every switch is in both audit
// trails. Either side can end the link at any time.
import type { NextApiRequest, NextApiResponse } from 'next'
import { createHash, randomBytes } from 'crypto'
import { supabaseAdmin } from '../supabase'
import { issueSession, verifyToken, type JWTPayload } from '../auth'
import { audit, govPlanOf } from './audit'
import { forgetWorkspaceAccess, workspaceAccess } from './guard'
import { govSettings } from './settings'
import { revokeSessions } from './sessions'
import { movePushTokens } from '../push-tokens'
import { revokeMemberCreatedKeys } from '../api-key-auth'
import { sendGovEmail, appUrl } from './emails'

export const INVITE_DAYS = 14
/** Most access first. */
export const WS_ROLES = ['admin', 'agent', 'viewer'] as const
export type WsRole = (typeof WS_ROLES)[number]

export class WsError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const hashToken = (t: string) => createHash('sha256').update(`wabek-ws-invite:${t}`).digest('hex')

/**
 * The agency (own) account id of a caller: an owner in their own account, or
 * an owner currently working in a client workspace. Team members → null.
 */
export function homeAccountId(user: Pick<JWTPayload, 'userId' | 'actualUserId' | 'ws'>): string | null {
  if (user.ws) return user.actualUserId || null
  return user.actualUserId ? null : user.userId
}

interface UserLite { id: string; name: string | null; email: string; is_active?: boolean | null }

async function usersById(ids: string[]): Promise<Map<string, UserLite>> {
  const m = new Map<string, UserLite>()
  if (!ids.length) return m
  const { data } = await supabaseAdmin().from('users').select('id, name, email, is_active').in('id', [...new Set(ids)])
  for (const u of (data || []) as UserLite[]) m.set(u.id, u)
  return m
}

/** An invitation nobody accepted in time: listed, but it no longer takes a place. */
const linkExpired = (l: Record<string, unknown>) => l.status === 'pending' && !!l.expires_at && new Date(String(l.expires_at)) < new Date()

/** The API keys and Wix links an agency made in the client's account. Done before its access changes, so a failure can be repeated. */
async function endAgencyKeys(clientId: string, agencyId: string) {
  if (!(await revokeMemberCreatedKeys(clientId, agencyId)).ok) throw new Error('the API keys of the agency could not be revoked')
}

export interface LinkOut {
  id: string; status: string; expired: boolean; role: WsRole; label: string | null; created_at: string; accepted_at: string | null; expires_at: string | null
  invite_email: string | null
  agency: { id: string; name: string; email: string } | null
  client: { id: string; name: string; email: string; active: boolean } | null
}

function shape(l: Record<string, unknown>, users: Map<string, UserLite>): LinkOut {
  const a = users.get(String(l.agency_id))
  const c = l.client_id ? users.get(String(l.client_id)) : undefined
  return {
    id: String(l.id), status: String(l.status), expired: linkExpired(l), role: (l.role as WsRole) || 'admin', label: (l.label as string) || null,
    created_at: String(l.created_at), accepted_at: (l.accepted_at as string) || null, expires_at: (l.expires_at as string) || null,
    invite_email: (l.invite_email as string) || null,
    agency: a ? { id: a.id, name: a.name || a.email, email: a.email } : null,
    client: c ? { id: c.id, name: c.name || c.email, email: c.email, active: c.is_active !== false } : null,
  }
}

/** Everything the workspaces page and the header switcher need. */
export async function workspaceState(home: string, current: string) {
  const db = supabaseAdmin()
  const { data: me } = await db.from('users').select('id, name, email').eq('id', home).maybeSingle()
  const [asAgency, asClient, invitesForMe] = await Promise.all([
    db.from('workspace_links').select('*').eq('agency_id', home).in('status', ['active', 'pending']).order('created_at', { ascending: false }).limit(200),
    db.from('workspace_links').select('*').eq('client_id', home).eq('status', 'active').order('created_at', { ascending: false }).limit(50),
    me?.email
      ? db.from('workspace_links').select('*').eq('status', 'pending').eq('invite_email', String(me.email).toLowerCase()).gt('expires_at', new Date().toISOString()).limit(20)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (asAgency.error) throw asAgency.error
  const rows = [...(asAgency.data || []), ...(asClient.data || []), ...((invitesForMe.data || []) as Record<string, unknown>[])] as Record<string, unknown>[]
  const users = await usersById(rows.flatMap(r => [r.agency_id, r.client_id]).filter(Boolean) as string[])
  const plan = await govPlanOf(home)
  const clients = ((asAgency.data || []) as Record<string, unknown>[]).map(r => shape(r, users))
  return {
    home: me ? { id: me.id, name: me.name || me.email, email: me.email } : { id: home, name: '', email: '' },
    current,
    agency_enabled: plan.allow_agency_mode,
    max_workspaces: plan.max_linked_workspaces,
    used_workspaces: clients.filter(c => !c.expired).length,
    clients,
    agencies: ((asClient.data || []) as Record<string, unknown>[]).map(r => shape(r, users)),
    invitations: ((invitesForMe.data || []) as Record<string, unknown>[]).filter(r => r.agency_id !== home).map(r => shape(r, users)),
  }
}

/** The agency invites a client account by email. Returns the accept link (also emailed). */
export async function createInvite(agencyId: string, by: string, input: { email: string; label?: string | null }): Promise<{ link: LinkOut; url: string; emailed: boolean }> {
  const plan = await govPlanOf(agencyId)
  if (!plan.allow_agency_mode) throw new WsError(403, 'plan_feature', 'Your plan does not include agency mode')
  const email = String(input.email || '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) throw new WsError(400, 'invalid_email', 'Enter a valid email address')
  const db = supabaseAdmin()
  const { data: me } = await db.from('users').select('name, email, language').eq('id', agencyId).maybeSingle()
  if (me?.email?.toLowerCase() === email) throw new WsError(400, 'self_invite', 'You cannot invite your own account')
  const { data: taken, error: takenErr } = await db.from('workspace_links').select('id, status, expires_at, invite_email').eq('agency_id', agencyId).in('status', ['active', 'pending'])
  if (takenErr) throw takenErr
  if (plan.max_linked_workspaces >= 0 && (taken || []).filter(l => !linkExpired(l)).length >= plan.max_linked_workspaces) {
    throw new WsError(403, 'limit_reached', 'You reached the number of client workspaces of your plan')
  }
  const token = randomBytes(24).toString('base64url')
  const { data, error } = await db.from('workspace_links').insert({
    agency_id: agencyId, invite_email: email, invite_token_hash: hashToken(token), label: input.label ? String(input.label).trim().slice(0, 80) || null : null,
    status: 'pending', role: 'admin', invited_by: by, expires_at: new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString(),
  }).select('*').single()
  if (error) throw error
  // The new invitation takes the place of expired ones to the same address.
  const old = (taken || []).filter(l => linkExpired(l) && l.invite_email === email).map(l => l.id)
  if (old.length) await db.from('workspace_links').update({ status: 'revoked', revoked_at: new Date().toISOString(), revoked_by: by, invite_token_hash: null }).in('id', old).eq('status', 'pending')
  const url = appUrl(`/dashboard/workspaces?invite=${encodeURIComponent(token)}`)
  const agencyName = String(me?.name || me?.email || 'An agency')
  const emailed = await sendGovEmail('invite', email, url, { agency: agencyName, email: String(me?.email || '') }, me?.language).catch(() => false)
  const users = await usersById([agencyId])
  return { link: shape(data as Record<string, unknown>, users), url, emailed }
}

/** Looks up a pending invitation by its token (for the accept screen). */
export async function inviteByToken(token: string): Promise<{ row: Record<string, unknown>; link: LinkOut } | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null
  const { data } = await supabaseAdmin().from('workspace_links').select('*').eq('invite_token_hash', hashToken(token)).eq('status', 'pending').maybeSingle()
  if (!data) return null
  const row = data as Record<string, unknown>
  if (row.expires_at && new Date(String(row.expires_at)) < new Date()) return null
  return { row, link: shape(row, await usersById([String(row.agency_id)])) }
}

/** A pending invitation by id (listed to the invited account by its email). */
export async function inviteById(id: string): Promise<{ row: Record<string, unknown>; link: LinkOut } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await supabaseAdmin().from('workspace_links').select('*').eq('id', id).eq('status', 'pending').maybeSingle()
  if (!data) return null
  const row = data as Record<string, unknown>
  if (row.expires_at && new Date(String(row.expires_at)) < new Date()) return null
  return { row, link: shape(row, await usersById([String(row.agency_id)])) }
}

/**
 * The client (an account owner whose email the invitation names) accepts it,
 * by the emailed token or — from their own "Invitations for you" list — by id.
 * Either way the invitation's email must be the signed-in account's.
 */
export async function acceptInvite(clientId: string, ref: { token?: string; id?: string }, role: WsRole): Promise<LinkOut> {
  const db = supabaseAdmin()
  const found = ref.token ? await inviteByToken(ref.token) : ref.id ? await inviteById(ref.id) : null
  if (!found) throw new WsError(404, 'invite_invalid', 'This invitation is invalid or has expired')
  const { data: me } = await db.from('users').select('id, email, sub_account_of').eq('id', clientId).maybeSingle()
  if (!me || me.sub_account_of) throw new WsError(403, 'owner_only', 'Only an account owner can accept')
  if (String(found.row.invite_email || '').toLowerCase() !== String(me.email).toLowerCase()) {
    throw new WsError(403, 'invite_other_email', 'This invitation was sent to another email address')
  }
  if (found.row.agency_id === clientId) throw new WsError(400, 'self_invite', 'You cannot link your own account')
  // An earlier active link between the same two accounts is replaced; the API keys made under it end with it.
  const { data: replaced, error: replacedErr } = await db.from('workspace_links').select('id')
    .eq('agency_id', String(found.row.agency_id)).eq('client_id', clientId).eq('status', 'active')
  if (replacedErr) throw replacedErr
  if (replaced?.length) {
    await endAgencyKeys(clientId, String(found.row.agency_id))
    const { error: endErr } = await db.from('workspace_links').update({ status: 'revoked', revoked_at: new Date().toISOString(), revoked_by: clientId }).in('id', replaced.map(l => l.id))
    if (endErr) throw endErr
  }
  const { data, error } = await db.from('workspace_links').update({
    client_id: clientId, status: 'active', role: (WS_ROLES as readonly string[]).includes(role) ? role : 'viewer',
    accepted_at: new Date().toISOString(), invite_token_hash: null,
  }).eq('id', String(found.row.id)).eq('status', 'pending').select('*').single()
  if (error) throw error
  forgetWorkspaceAccess(String(found.row.agency_id), clientId)
  return shape(data as Record<string, unknown>, await usersById([String(found.row.agency_id), clientId]))
}

/** Either side ends a link (or the agency withdraws / the client declines an invitation). */
export async function endLink(home: string, id: string): Promise<Record<string, unknown>> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('workspace_links').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  const row = data as Record<string, unknown> | null
  if (!row) throw new WsError(404, 'not_found', 'Not found')
  const { data: me } = await db.from('users').select('email').eq('id', home).maybeSingle()
  const invitedMe = row.status === 'pending' && me?.email && String(row.invite_email || '').toLowerCase() === String(me.email).toLowerCase()
  if (row.agency_id !== home && row.client_id !== home && !invitedMe) throw new WsError(404, 'not_found', 'Not found')
  const status = row.status === 'pending' && row.agency_id !== home ? 'declined' : 'revoked'
  if (row.status === 'active') await endAgencyKeys(String(row.client_id), String(row.agency_id))
  const { error: endErr } = await db.from('workspace_links').update({ status, revoked_at: new Date().toISOString(), revoked_by: home, invite_token_hash: null }).eq('id', id)
  if (endErr) throw endErr
  if (row.client_id) forgetWorkspaceAccess(String(row.agency_id), String(row.client_id))
  return row
}

/** The client changes the access level of an agency. Less access also ends the API keys it made. */
export async function setLinkRole(clientId: string, id: string, role: WsRole): Promise<void> {
  if (!(WS_ROLES as readonly string[]).includes(role)) throw new WsError(400, 'invalid_role', 'Invalid role')
  const db = supabaseAdmin()
  const { data: before, error: beforeErr } = await db.from('workspace_links').select('role, agency_id').eq('id', id).eq('client_id', clientId).eq('status', 'active').maybeSingle()
  if (beforeErr) throw beforeErr
  if (!before) throw new WsError(404, 'not_found', 'Not found')
  if (WS_ROLES.indexOf(role) > WS_ROLES.indexOf(before.role as WsRole)) await endAgencyKeys(clientId, String(before.agency_id))
  const { data, error } = await db.from('workspace_links').update({ role }).eq('id', id).eq('client_id', clientId).eq('status', 'active').select('agency_id')
  if (error) throw error
  if (!data?.length) throw new WsError(404, 'not_found', 'Not found')
  forgetWorkspaceAccess(String(before.agency_id), clientId)
}

/**
 * Switches the caller's session into a client workspace (clientId) or back
 * home (null): a new session token, the old session revoked, an audit event
 * in both accounts.
 */
export async function switchWorkspace(req: NextApiRequest, res: NextApiResponse, user: JWTPayload, target: string | null): Promise<{ workspace: string }> {
  const home = homeAccountId(user)
  if (!home) throw new WsError(403, 'owner_only', 'Only an account owner can switch workspaces')
  const db = supabaseAdmin()
  const { data: self } = await db.from('users').select('id, email, role, token_version, otp_mode').eq('id', home).maybeSingle()
  if (!self) throw new WsError(401, 'unauthorized', 'Unauthorized')
  const actor = { userId: home, actualUserId: undefined, email: self.email as string }
  if (target && target !== home) {
    if (!(await govPlanOf(home)).allow_agency_mode) throw new WsError(403, 'plan_feature', 'Your plan does not include agency mode')
    const access = await workspaceAccess(home, target)
    if (!access) throw new WsError(404, 'not_found', 'You do not have access to this workspace')
    const s = await govSettings(target)
    if (s.enforce_2fa_members && !['always', 'new_device'].includes(String(self.otp_mode || ''))) {
      throw new WsError(403, 'two_factor_required', 'This workspace requires two-step verification. Turn it on in Settings → Security first.')
    }
  }
  const ws = target && target !== home ? target : null
  const token = await issueSession(res, { ...self, sub_account_of: null } as never, { req, method: ws ? 'workspace' : 'home', ws })
  if (user.sid) {
    // A phone stays signed in: its notifications go on under the new session.
    await movePushTokens(user.sid, (await verifyToken(token))?.sid || null)
    try { await revokeSessions({ ids: [user.sid], userId: home, by: home }) } catch { /* best effort */ }
  }
  const from = user.ws || home
  const to = ws || home
  await audit(req, actor, home, { action: 'switch', entity_type: 'workspace', entity_id: to, summary: ws ? 'entered client workspace' : 'returned to own workspace' })
  if (ws) await audit(req, { ...actor, ws }, ws, { action: 'switch', entity_type: 'workspace', entity_id: home, summary: `agency ${self.email} entered` })
  else if (from !== home) await audit(req, { ...actor, ws: from }, from, { action: 'switch', entity_type: 'workspace', entity_id: home, summary: `agency ${self.email} left` })
  return { workspace: to }
}

/** Agency view: key numbers of each linked client workspace. */
export async function agencyOverview(home: string): Promise<{ id: string; name: string; email: string; role: WsRole; contacts: number; open_deals: number; open_tickets: number; messages_30d: number }[]> {
  const db = supabaseAdmin()
  const { data } = await db.from('workspace_links').select('client_id, role').eq('agency_id', home).eq('status', 'active').limit(100)
  const links = (data || []) as { client_id: string; role: WsRole }[]
  const users = await usersById(links.map(l => l.client_id))
  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const head = async (p: PromiseLike<{ count: number | null }>) => { try { return (await p).count || 0 } catch { return 0 } }
  return Promise.all(links.map(async l => {
    const u = users.get(l.client_id)
    const [contacts, deals, tickets, messages] = await Promise.all([
      head(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', l.client_id)),
      head(db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', l.client_id).eq('status', 'open')),
      head(db.from('helpdesk_tickets').select('id', { count: 'exact', head: true }).eq('user_id', l.client_id).not('status', 'in', '(resolved,closed)')),
      head(db.from('messages').select('id', { count: 'exact', head: true }).eq('user_id', l.client_id).gte('created_at', since)),
    ])
    return { id: l.client_id, name: u?.name || u?.email || '', email: u?.email || '', role: l.role, contacts, open_deals: deals, open_tickets: tickets, messages_30d: messages }
  }))
}
