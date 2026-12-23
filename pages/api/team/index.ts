import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { getUserPlan } from '@/lib/middleware'
import { v4 as uuidv4 } from 'uuid'
import crypto from 'crypto'
import { effectivePermissions, parseStoredPermissions, presetOf, roleForPreset } from '@/lib/team-permissions'

const INVITE_TTL_DAYS = 7
const VALID_ROLES = ['agent', 'admin', 'viewer']

type DB = ReturnType<typeof supabaseAdmin>

/**
 * How many people the owner may have on the team (active + pending invites),
 * from the plan's max_team_members — the owner is NOT counted: a plan with 3
 * allows 3 team members besides the owner. -1 = unlimited. Expired plan / no plan → the
 * Free plan. Same reading of 0 as checkPlanLimit (not set = unlimited unless
 * PLAN_LIMIT_ZERO=none).
 */
async function teamInviteLimit(db: DB, ownerId: string): Promise<{ seats: number; invites: number }> {
  let plan = await getUserPlan(ownerId)
  if (!plan) {
    const { data: free } = await db.from('plans').select('*').ilike('name', 'free').order('id').limit(1)
    plan = free?.[0] || null
  }
  if (!plan) return { seats: -1, invites: -1 } // no Free plan configured → don't block
  const n = parseInt(String(plan.max_team_members ?? 1), 10)
  if (!Number.isFinite(n) || n < 0) return { seats: -1, invites: -1 }
  if (n === 0) return process.env.PLAN_LIMIT_ZERO === 'none' ? { seats: 0, invites: 0 } : { seats: -1, invites: -1 }
  return { seats: n, invites: n }
}

function inviteExpired(r: Record<string, any>): boolean {
  if (r.status !== 'pending') return false
  const issued = new Date(r.invited_at || r.created_at || 0).getTime()
  const exp = r.invite_expires_at ? new Date(r.invite_expires_at).getTime() : issued + INVITE_TTL_DAYS * 86400000
  return exp < Date.now()
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const isOwner = !user.actualUserId

  if (req.method === 'GET') {
    // invite_token is a secret — never selected here.
    // select('*') so this keeps working before migration 037 adds `permissions`.
    const { data: rows, error: membersErr } = await db.from('team_members')
      .select('*')
      .eq('owner_id', user.userId)
      .order('created_at')
    if (membersErr) console.error('[team GET] error:', membersErr.message)
    const members = (rows || []).map((r: Record<string, any>) => ({
      id: r.id, owner_id: r.owner_id, user_id: r.user_id, name: r.name, email: r.email,
      role: r.role, status: r.status, created_at: r.created_at,
      preset: presetOf(r.role, r.permissions),
      permissions: effectivePermissions(r.role, r.permissions),
      pending_instances: Array.isArray(r.permissions?.instances) ? r.permissions.instances : [],
      numbers_limited: r.numbers_limited === true,
    }))

    // Get allowed instances for each member, and the owner's for the inbox permissions UI
    const memberIds = members.map(m => m.user_id).filter(Boolean)
    const [{ data: perms, error: permsErr }, { data: owned, error: ownedErr }] = await Promise.all([
      memberIds.length
        ? db.from('team_member_instances').select('member_user_id, instance_id').in('member_user_id', memberIds)
        : { data: [] as { member_user_id: string; instance_id: string }[], error: null },
      db.from('whatsapp_instances').select('id, phone_number, display_name, status').eq('user_id', user.userId),
    ])
    if (permsErr || ownedErr) {
      console.error('[team GET] numbers error:', (permsErr || ownedErr)?.message)
      return res.status(500).json({ error: 'Could not load the team' })
    }
    // API keys that stop while their creator is suspended (named in the suspend dialog, which only the owner has).
    const keyCount: Record<string, number> = {}
    if (isOwner && memberIds.length > 0) {
      const { data: keys } = await db.from('api_keys').select('created_by')
        .eq('user_id', user.userId).eq('is_active', true).in('created_by', memberIds)
      for (const k of keys || []) keyCount[k.created_by] = (keyCount[k.created_by] || 0) + 1
    }

    const enriched = members.map(m => {
      const ids: string[] = m.user_id ? (perms || []).filter(p => p.member_user_id === m.user_id).map(p => p.instance_id) : m.pending_instances
      const allowed_instances = ids.filter(id => (owned || []).some(i => i.id === id))
      return { ...m, allowed_instances, numbers_limited: m.numbers_limited || allowed_instances.length > 0, ...(isOwner ? { api_keys: keyCount[m.user_id] || 0 } : {}) }
    })
    // The connected numbers, and offline ones somebody is limited to.
    const instances = (owned || []).filter(i => ['connected', 'active'].includes(i.status) || enriched.some(m => m.allowed_instances.includes(i.id)))

    // Plan seats (team members, owner not counted) for the invite button / counter.
    const lim = user.role === 'admin' ? { seats: -1, invites: -1 } : await teamInviteLimit(db, user.userId)
    const usedSeats = (rows || []).filter((r: Record<string, any>) => (r.status === 'active' || r.status === 'pending') && !inviteExpired(r)).length

    // The account owner (conversations can be assigned to them too).
    const { data: ownerRow } = await db.from('users').select('id, name, email').eq('id', user.userId).maybeSingle()

    return res.status(200).json({
      members: enriched, instances, seats: { limit: lim.seats, used: usedSeats },
      owner: ownerRow ? { id: ownerRow.id, name: ownerRow.name || ownerRow.email, email: ownerRow.email } : null,
    })
  }

  if (req.method === 'POST') {
    // Team management is owner-only.
    if (!isOwner) return res.status(403).json({ error: 'Only the account owner can do this', code: 'member_forbidden' })

    const { email: rawEmail, name: rawName, role: rawRole = 'agent', permissions: rawPerms, instances: rawInstances, numbers_limited: rawLimited } = req.body || {}
    if (typeof rawEmail !== 'string' || typeof rawName !== 'string' || !rawEmail || !rawName.trim()) {
      return res.status(400).json({ error: 'email and name required', code: 'invalid_input' })
    }
    const email = rawEmail.toLowerCase().trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
    const name = rawName.trim().slice(0, 100)
    // Per-section permissions ({ preset, areas }) win over the plain role.
    const perms = parseStoredPermissions(rawPerms)
    const role = perms ? roleForPreset(perms.preset, perms.areas) : VALID_ROLES.includes(rawRole) ? rawRole : 'agent'

    const { data: owner } = await db.from('users').select('name, email').eq('id', user.userId).maybeSingle()
    if (owner?.email?.toLowerCase() === email) return res.status(400).json({ error: 'You cannot invite yourself', code: 'invite_self' })

    const { data: dups } = await db.from('team_members')
      .select('*').eq('owner_id', user.userId).eq('email', email).in('status', ['pending', 'active'])
    for (const d of dups || []) {
      const issued = new Date(d.invited_at || d.created_at || 0).getTime()
      const exp = d.invite_expires_at ? new Date(d.invite_expires_at).getTime() : issued + INVITE_TTL_DAYS * 86400000
      if (d.status === 'pending' && exp < Date.now()) {
        await db.from('team_members').delete().eq('id', d.id).eq('status', 'pending') // stale invite
        continue
      }
      return res.status(409).json({ error: 'This person is already on your team or has a pending invite', code: 'already_on_team' })
    }

    // Plan seats: active members + pending (unexpired) invites.
    if (user.role !== 'admin') {
      const lim = await teamInviteLimit(db, user.userId)
      if (lim.invites >= 0) {
        const { data: team, error: teamErr } = await db.from('team_members')
          .select('*').eq('owner_id', user.userId).in('status', ['pending', 'active'])
        if (teamErr) {
          console.error('[team invite] count failed:', teamErr.message)
          return res.status(500).json({ error: 'Could not create invitation', code: 'server_error' })
        }
        const used = (team || []).filter((r: Record<string, any>) => !inviteExpired(r)).length
        if (used >= lim.invites) {
          return res.status(403).json({
            error: lim.invites > 0
              ? `Your plan allows ${lim.seats} team members. Upgrade your plan to invite more people.`
              : 'Team members are not included in your plan.',
            code: 'team_limit', upgrade_required: true, limit: lim.seats, current: used + 1,
          })
        }
      }
    }

    const inviteToken = crypto.randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()

    const row: Record<string, unknown> = {
      id: uuidv4(),
      owner_id: user.userId,
      email,
      name,
      role,
      invite_token: inviteToken,
      invite_expires_at: expiresAt,
      status: 'pending',
    }
    // Numbers the member may use (applied when the invite is accepted); numbers_limited says whether an empty list means all or none.
    const limited = typeof rawLimited === 'boolean' ? rawLimited : Array.isArray(rawInstances) && rawInstances.length > 0
    const instances = limited && Array.isArray(rawInstances) ? rawInstances.filter((x: unknown) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 50) : []
    if (limited) row.numbers_limited = true
    if ((perms && role !== 'admin') || instances.length) row.permissions = { ...(perms && role !== 'admin' ? perms : {}), ...(instances.length ? { instances } : {}) }
    let { data, error } = await db.from('team_members').insert(row)
      .select('id, owner_id, user_id, name, email, role, status, created_at').single()
    if (error && !limited && (isMissingDbObject(error) || /invite_expires_at|permissions/i.test(error.message || ''))) {
      // Migration 027/037 not applied yet — expiry falls back to invited_at/created_at + 7 days,
      // and the member gets the plain role's default sections.
      delete row.invite_expires_at
      delete row.permissions
      ;({ data, error } = await db.from('team_members').insert(row)
        .select('id, owner_id, user_id, name, email, role, status, created_at').single())
    }
    if (error) {
      console.error('[team invite] insert failed:', error.message)
      return res.status(500).json({ error: 'Could not create invitation', code: 'server_error' })
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
    const inviteUrl = `${appUrl}/auth/team-invite?token=${inviteToken}`

    try {
      const { sendEmail } = await import('@/lib/email')
      const { renderEmail, getUserEmailLang, getEmailLangByAddress, formatEmailDuration } = await import('@/lib/email-templates')
      const { data: wl } = await db.from('white_label_settings').select('brand_name').eq('user_id', user.userId).maybeSingle()
      const platformName = wl?.brand_name || process.env.NEXT_PUBLIC_APP_NAME || 'WABEK'
      // Invitee's own language when they already have an account, else the inviter's.
      const lang = (await getEmailLangByAddress(email)) || (await getUserEmailLang(user.userId))
      const mail = await renderEmail('team_invite', lang, {
        inviter: owner?.name || platformName,
        team: platformName,
        url: inviteUrl,
        expires_in: formatEmailDuration(INVITE_TTL_DAYS, 'day', lang),
      })
      await sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text })
    } catch (emailErr: any) {
      console.error('[team invite] email send failed:', emailErr?.message)
    }

    // Returned to the owner only (owner-only endpoint) so they can share it manually.
    return res.status(201).json({ member: data, inviteUrl })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
