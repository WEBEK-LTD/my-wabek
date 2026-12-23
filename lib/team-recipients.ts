// Which team members of an account may receive a notification (web bell or
// mobile push) about something in a dashboard section. Server-only.
//
// A member receives it only while their membership is active, their level on
// the section is at least "view", and — for things about one WhatsApp number —
// the number is one they may use (Team → Inboxes; no rows = all numbers). Things
// about one customer (`about`) go only to members whose record access has them.
import { supabaseAdmin } from './supabase'
import { effectivePermissions, levelAllows, type MemberRoleName, type PermGroup } from './team-permissions'
import { limitsInUse, recordAccess, type RecordAccess } from './governance/scope'

export interface TeamAudience {
  /** Active members of the account (user ids). */
  active: Set<string>
  /** Active members who may see this notification. */
  allowed: Set<string>
}

export async function teamAudience(
  ownerId: string,
  group: PermGroup | null,
  instanceId?: string | null,
  onlyUserIds?: string[],
  about?: (access: RecordAccess) => Promise<boolean>,
): Promise<TeamAudience | null> {
  const out: TeamAudience = { active: new Set(), allowed: new Set() }
  const db = supabaseAdmin()
  // select('*'): `permissions` only exists after migration 037.
  let q = db.from('team_members').select('*').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null)
  if (onlyUserIds) {
    if (!onlyUserIds.length) return out
    q = q.in('user_id', onlyUserIds.slice(0, 200))
  }
  const { data: members, error } = await q.limit(200)
  if (error) return null // unknown: callers must not treat members as removed
  if (!members?.length) return out

  const ids = members.map(m => m.user_id as string)
  let byMember: Record<string, string[]> = {}
  if (instanceId) {
    const { data: rows, error: instErr } = await db.from('team_member_instances').select('member_user_id, instance_id').in('member_user_id', ids)
    if (instErr) return null
    byMember = {}
    for (const r of rows || []) (byMember[r.member_user_id as string] ||= []).push(r.instance_id as string)
  }

  for (const m of members as Record<string, unknown>[]) {
    const uid = m.user_id as string
    out.active.add(uid)
    const role: MemberRoleName = m.role === 'admin' || m.role === 'agent' ? m.role : 'viewer'
    if (group) {
      const perms = effectivePermissions(role, m.permissions)
      if (!levelAllows(perms[group], 'view')) continue
    }
    if (instanceId) {
      const limited = byMember[uid]
      if (limited && limited.length && !limited.includes(instanceId)) continue
    }
    out.allowed.add(uid)
  }

  if (about && out.allowed.size) {
    try {
      if (await limitsInUse(ownerId)) await Promise.all((members as Record<string, unknown>[]).map(async m => {
        const uid = m.user_id as string
        if (!out.allowed.has(uid)) return
        const role: MemberRoleName = m.role === 'admin' || m.role === 'agent' ? m.role : 'viewer'
        const access = await recordAccess({ userId: ownerId, actualUserId: uid, memberRole: role, memberPermissions: effectivePermissions(role, m.permissions) })
        if (access.limited && !(await about(access))) out.allowed.delete(uid)
      }))
    } catch (e) {
      console.error('[team-recipients]', (e as Error)?.message)
      return null
    }
  }
  return out
}
