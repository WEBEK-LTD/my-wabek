import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { ACCOUNT_SUSPENDED_ERROR, hashPassword, issueSession, generateApiKey, getAuthUser, getTokenFromRequest } from '@/lib/auth'
import { isAccountSuspended } from '@/lib/account-state'
import { authRateLimitAsync, getUserPlanOrThrow } from '@/lib/middleware'
import { inviteExpired, noSeatLeft } from '@/lib/team-seats'
import { audit } from '@/lib/governance/audit'
import { v4 as uuidv4 } from 'uuid'
import { pickLang } from '@/lib/impersonation/policy'
import { newPasswordProblem } from '@/lib/password-rule'

type Db = ReturnType<typeof supabaseAdmin>

/** What someone with an account of their own cannot open while they are on a team; null = nothing there. */
async function ownAccount(db: Db, userId: string) {
  const [numbers, contacts, plan] = await Promise.all([
    db.from('whatsapp_instances').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    getUserPlanOrThrow(userId),
  ])
  if (numbers.error || contacts.error) throw numbers.error || contacts.error
  const own = { numbers: numbers.count || 0, contacts: contacts.count || 0, plan: Number(plan?.price_monthly) > 0 ? String(plan!.name) : null }
  return own.numbers || own.contacts || own.plan ? own : null
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  const { token, password, leave_own_account } = req.body || {}
  if (typeof token !== 'string' || !/^[a-f0-9]{32,128}$/i.test(token)) {
    return res.status(400).json({ error: 'token required' })
  }

  const db = supabaseAdmin()
  const failed = (what: string, e: { message?: string }) => {
    console.error(`[team accept] ${what} failed:`, e.message)
    return res.status(500).json({ error: 'Could not accept invitation', code: 'server_error' })
  }
  const { data: invite, error: inviteErr } = await db.from('team_members').select('*')
    .eq('invite_token', token).eq('status', 'pending').maybeSingle()
  if (inviteErr) return failed('lookup', inviteErr)
  if (!invite || inviteExpired(invite)) return res.status(404).json({ error: 'Invalid or expired invitation' })
  if (await isAccountSuspended(invite.owner_id, { fresh: true })) return res.status(403).json(ACCOUNT_SUSPENDED_ERROR)

  // The plan may have got smaller since the invitation was sent.
  try {
    if (await noSeatLeft(db, invite.owner_id, invite.id)) return res.status(409).json({ error: 'This team has no free seat. Ask the account owner to upgrade the plan or free a seat.', code: 'team_full' })
  } catch (e) {
    return failed('seat count', e as Error)
  }

  const email = String(invite.email || '').toLowerCase()

  const invited = (invite.permissions as { instances?: unknown } | null)?.instances
  const invitedIds = Array.isArray(invited) ? invited.filter(x => typeof x === 'string').slice(0, 50) : []

  // Single use: only the request that flips pending → active (and clears the
  // token) may continue.
  const consume = async (userId: string | null) => {
    const { data } = await db.from('team_members').update({
      ...(userId ? { user_id: userId } : {}),
      ...(invitedIds.length ? { numbers_limited: true } : {}),
      status: 'active',
      joined_at: new Date().toISOString(),
      invite_token: null,
    }).eq('id', invite.id).eq('status', 'pending').eq('invite_token', token).select('id')
    return !!data?.length
  }
  // A later step failed: the invitation is open again.
  const reopen = () => db.from('team_members').update({ user_id: null, status: 'pending', joined_at: null, invite_token: token }).eq('id', invite.id)

  // Numbers chosen in the invite → team_member_instances. The membership is limited (numbers_limited)
  // from the moment it is active, so a number that cannot be added here is missing, never open.
  const applyInviteNumbers = async (memberUserId: string) => {
    if (!invitedIds.length) return
    const { data: owned, error } = await db.from('whatsapp_instances').select('id').eq('user_id', invite.owner_id).in('id', invitedIds)
    const rows = (owned || []).map(o => ({ member_user_id: memberUserId, instance_id: o.id }))
    const failed = error || (rows.length ? (await db.from('team_member_instances').upsert(rows, { onConflict: 'member_user_id,instance_id', ignoreDuplicates: true })).error : null)
    if (failed) console.error('[team accept] numbers of the invitation were not saved:', failed.message)
  }

  const joined = (memberUserId: string, memberEmail: string) => audit(req, { userId: invite.owner_id, actualUserId: memberUserId, email: memberEmail },
    { action: 'accept', entity_type: 'team', entity_id: invite.id, summary: memberEmail })

  const { data: existing, error: existingErr } = await db.from('users')
    .select('id, email, role, is_active, sub_account_of').eq('email', email).maybeSingle()

  if (existingErr) return failed('account lookup', existingErr)

  // ── The invited email already has an account ──────────────────────────────
  // NEVER mint a token for it from the invite. The person must already be
  // logged in as that exact account to accept.
  if (existing) {
    const auth = await getAuthUser(req)
    const selfId = auth.ok ? (auth.payload.actualUserId || auth.payload.userId) : null
    if (!auth.ok || selfId !== existing.id) {
      return res.status(409).json({
        error: 'An account with this email already exists. Log in with that account, then open the invitation link again to accept it.',
        requiresLogin: true,
      })
    }
    if (existing.is_active === false) return res.status(403).json(ACCOUNT_SUSPENDED_ERROR)
    if (existing.role === 'admin') return res.status(400).json({ error: 'Admin accounts cannot join a team' })
    if (existing.id === invite.owner_id) return res.status(400).json({ error: 'You cannot join your own team' })
    if (existing.sub_account_of && existing.sub_account_of !== invite.owner_id) {
      return res.status(409).json({ error: 'This account already belongs to another team' })
    }

    // Their login opens the team's account from now on: what they have themselves is only left with their consent.
    if (!existing.sub_account_of && leave_own_account !== true) {
      try {
        const own = await ownAccount(db, existing.id)
        if (own) return res.status(409).json({ error: 'You have a WABEK account of your own. While you are on this team you cannot open it. Confirm, or ask for an invitation to another email address.', code: 'own_account', own })
      } catch (e) {
        return failed('own account check', e as Error)
      }
    }

    if (!(await consume(existing.id))) return res.status(404).json({ error: 'Invalid or expired invitation' })
    const { error: linkErr } = await db.from('users').update({ sub_account_of: invite.owner_id }).eq('id', existing.id)
    if (linkErr) {
      await reopen()
      return failed('joining', linkErr)
    }
    await applyInviteNumbers(existing.id)
    await joined(existing.id, existing.email)

    return res.status(200).json({
      success: true,
      user: { id: existing.id, email: existing.email, name: invite.name, role: existing.role, sub_account_of: invite.owner_id },
      // The caller's own, already-valid session (no new identity is issued).
      token: getTokenFromRequest(req),
    })
  }

  // ── New account for the invitee ───────────────────────────────────────────
  const problem = await newPasswordProblem(typeof password === 'string' ? password : '')
  if (problem) return res.status(400).json(problem)

  const userId = uuidv4()
  if (!(await consume(null))) return res.status(404).json({ error: 'Invalid or expired invitation' })

  const passwordHash = await hashPassword(password)
  const { data: user, error } = await db.from('users').insert({
    id: userId,
    email,
    name: invite.name,
    password_hash: passwordHash,
    role: 'user',
    api_key: generateApiKey().key,
    is_active: true,
    is_verified: true,
    sub_account_of: invite.owner_id,
    language: pickLang(req.cookies?.wabek_lang, req.headers['accept-language']),
  }).select('*').single()

  if (error || !user) {
    console.error('[team accept] user insert failed:', error?.message)
    await reopen()
    return res.status(500).json({ error: 'Could not accept invitation' })
  }
  const { error: memberErr } = await db.from('team_members').update({ user_id: user.id }).eq('id', invite.id)
  if (memberErr) {
    await db.from('users').delete().eq('id', user.id)
    await reopen()
    return failed('joining', memberErr)
  }
  await applyInviteNumbers(user.id)
  await joined(user.id, user.email)

  const jwtToken = await issueSession(res, user, { req, method: 'invite' })
  return res.status(200).json({ success: true, user: { id: user.id, email: user.email, name: user.name, role: user.role, sub_account_of: invite.owner_id }, token: jwtToken })
}
