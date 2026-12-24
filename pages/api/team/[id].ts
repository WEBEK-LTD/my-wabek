import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole, bumpTokenVersion } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { revokeMemberCreatedKeys } from '@/lib/api-key-auth'
import { forgetMember } from '@/lib/team-people'
import { noSeatLeft } from '@/lib/team-seats'
import { effectivePermissions, parseStoredPermissions, presetOf, roleForPreset } from '@/lib/team-permissions'
import { auditChange, audit } from '@/lib/governance/audit'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Sets the numbers of a member. New ones first: a step that fails never leaves a limited member without a row. */
async function saveMemberNumbers(db: ReturnType<typeof supabaseAdmin>, memberUserId: string, ids: string[]): Promise<boolean> {
  const { data, error } = await db.from('team_member_instances').select('instance_id').eq('member_user_id', memberUserId)
  if (error) return false
  const had = (data || []).map(r => r.instance_id as string)
  const added = ids.filter(id => !had.includes(id))
  const removed = had.filter(id => !ids.includes(id))
  if (added.length && (await db.from('team_member_instances').insert(added.map(id => ({ member_user_id: memberUserId, instance_id: id })))).error) return false
  return !removed.length || !(await db.from('team_member_instances').delete().eq('member_user_id', memberUserId).in('instance_id', removed)).error
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // Team management is owner-only.
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const { id } = req.query
  if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid member id' })

  const { data: member, error: memberErr } = await db.from('team_members')
    .select('*').eq('id', id).eq('owner_id', user.userId).maybeSingle()
  if (memberErr) return res.status(500).json({ error: 'Could not load the member' })
  if (!member) return res.status(404).json({ error: 'Member not found' })

  if (req.method === 'PUT') {
    let pendingInstances: string[] | null = null
    const { role, status, toggle_instance, permissions, instances, numbers_limited } = req.body || {}

    // A suspended member gave their seat back: it may be taken by now.
    if (status === 'active' && member.status === 'suspended') {
      try {
        const full = await noSeatLeft(db, user.userId, member.id)
        if (full) return res.status(403).json(full)
      } catch (e) {
        console.error('[team PUT] seat count failed:', (e as Error).message)
        return res.status(500).json({ error: 'Could not update member' })
      }
    }

    // Full list of numbers the member may use. An empty list lifts a limit only
    // together with numbers_limited: false (their numbers may just be gone).
    let instancesSaved = false
    let limited = member.numbers_limited === true
    if (Array.isArray(instances)) {
      const ids = instances.filter((x: unknown) => typeof x === 'string' && UUID_RE.test(x)).slice(0, 50)
      const { data: owned, error: ownedErr } = ids.length
        ? await db.from('whatsapp_instances').select('id').eq('user_id', user.userId).in('id', ids)
        : { data: [] as { id: string }[], error: null }
      if (ownedErr) return res.status(500).json({ error: 'Could not update member' })
      limited = typeof numbers_limited === 'boolean' ? numbers_limited : instances.length > 0 || limited
      const keep = limited ? (owned || []).map(o => o.id as string) : []
      if (member.user_id) {
        if (!(await saveMemberNumbers(db, member.user_id, keep))) return res.status(500).json({ error: 'Could not update member' })
      } else {
        pendingInstances = keep // pending invite: applied on accept
      }
      instancesSaved = true
    }

    if (toggle_instance) {
      if (!member.user_id) return res.status(404).json({ error: 'Member not found' })
      if (typeof toggle_instance !== 'string' || !UUID_RE.test(toggle_instance)) {
        return res.status(400).json({ error: 'Invalid instance id' })
      }

      // Security: verify instance belongs to this owner
      const { data: inst } = await db.from('whatsapp_instances')
        .select('id').eq('id', toggle_instance).eq('user_id', user.userId).maybeSingle()
      if (!inst) return res.status(403).json({ error: 'Instance not found or not yours' })

      const { data: existing, error: rowErr } = await db.from('team_member_instances')
        .select('id').eq('member_user_id', member.user_id).eq('instance_id', toggle_instance).maybeSingle()
      if (rowErr) return res.status(500).json({ error: 'Could not update member' })

      // Picking single numbers limits the member to them: taking the last one away leaves none, not all.
      const { error: limitErr } = await db.from('team_members').update({ numbers_limited: true }).eq('id', id).eq('owner_id', user.userId)
      if (limitErr && !isMissingDbObject(limitErr)) return res.status(500).json({ error: 'Could not update member' })
      const { error: toggleErr } = existing
        ? await db.from('team_member_instances')
          .delete().eq('member_user_id', member.user_id).eq('instance_id', toggle_instance)
        : await db.from('team_member_instances')
          .insert({ member_user_id: member.user_id, instance_id: toggle_instance })
      if (toggleErr) return res.status(500).json({ error: 'Could not update member' })
      return res.status(200).json({ success: true })
    }

    const updates: Record<string, unknown> = {}
    if (role && ['agent', 'admin', 'viewer'].includes(role)) { updates.role = role; updates.permissions = null }
    if (permissions !== undefined) {
      const p = parseStoredPermissions(permissions)
      if (!p) return res.status(400).json({ error: 'Invalid permissions' })
      updates.role = roleForPreset(p.preset, p.areas)
      updates.permissions = updates.role === 'admin' ? null : p
    }
    // An open invitation keeps its numbers in `permissions`: a new role or new sections leave them as they are.
    if (!member.user_id && (pendingInstances || updates.permissions !== undefined)) {
      const stored = member.permissions as { instances?: string[] } | null
      const base = (updates.permissions !== undefined ? updates.permissions : stored) as Record<string, unknown> | null
      updates.permissions = { ...(base || {}), instances: pendingInstances || stored?.instances || [] }
    }
    if (limited !== (member.numbers_limited === true)) updates.numbers_limited = limited
    if (status && ['active', 'suspended'].includes(status)) updates.status = status
    if (instancesSaved && Object.keys(updates).length === 0) return res.status(200).json({ success: true })
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nothing to update' })
    // A pending invite can only become active by being accepted.
    if (updates.status === 'active' && member.status === 'pending') {
      return res.status(400).json({ error: 'Invitation has not been accepted yet' })
    }

    let { data, error } = await db.from('team_members')
      .update(updates).eq('id', id).eq('owner_id', user.userId)
      .select('*').single()
    if (error && permissions === undefined && 'permissions' in updates && /permissions/i.test(error.message || '')) {
      // Plain role change before migration 037: nothing to reset.
      delete updates.permissions
      ;({ data, error } = await db.from('team_members').update(updates).eq('id', id).eq('owner_id', user.userId).select('*').single())
    }
    if (error) {
      console.error('[team PUT] update failed:', error.message)
      if (/permissions/i.test(error.message || '')) return res.status(503).json({ error: 'Permissions are not available yet (database migration 037 pending)' })
      return res.status(500).json({ error: 'Could not update member' })
    }

    if (member.user_id && updates.status === 'suspended') {
      // Access stops immediately: requireAuth only maps active memberships,
      // and outstanding tokens are revoked. API keys the member created are
      // refused until they are active again (lib/api-key-auth.ts lookupApiKey).
      await bumpTokenVersion(member.user_id)
    }
    if (member.user_id && updates.status === 'active') {
      // Re-link a reactivated member (only if not attached to another account).
      const { error: linkErr } = await db.from('users').update({ sub_account_of: user.userId })
        .eq('id', member.user_id).is('sub_account_of', null)
      if (linkErr) {
        console.error('[team PUT] linking the member failed:', linkErr.message)
        return res.status(500).json({ error: 'Could not update member' })
      }
    }
    // New permissions apply on the member's next request (requireAuth reads them from the DB).
    const m = data as Record<string, any>
    await auditChange(req, user, 'permissions', id, member as Record<string, unknown>, { role: m.role, status: m.status, permissions: m.permissions }, { summary: m.email })
    return res.status(200).json({ member: {
      id: m.id, owner_id: m.owner_id, user_id: m.user_id, name: m.name, email: m.email, role: m.role, status: m.status, created_at: m.created_at,
      preset: presetOf(m.role, m.permissions), permissions: effectivePermissions(m.role, m.permissions),
    } })
  }

  if (req.method === 'DELETE') {
    // Access ends first; the row goes last, so removing can be repeated when a step in between fails.
    const failed = (what: string, message?: string) => {
      console.error(`[team DELETE] ${what} failed:`, message)
      return res.status(500).json({ error: 'Could not remove the member' })
    }
    if (member.user_id) {
      const { error: stopErr } = await db.from('team_members').update({ status: 'suspended' }).eq('id', id).eq('owner_id', user.userId)
      if (stopErr) return failed('ending access', stopErr.message)
      await bumpTokenVersion(member.user_id)
      // API keys and Wix store links the member created stop working with them.
      if (!(await revokeMemberCreatedKeys(user.userId, member.user_id)).ok) return failed('revoking API keys')
      const { error: numbersErr } = await db.from('team_member_instances').delete().eq('member_user_id', member.user_id)
      if (numbersErr) return failed('removing numbers', numbersErr.message)
      // Detach from this owner's account: they are back in their own.
      const { error: linkErr } = await db.from('users').update({ sub_account_of: null })
        .eq('id', member.user_id).eq('sub_account_of', user.userId)
      if (linkErr) return failed('detaching', linkErr.message)
      await forgetMember(db, user.userId, member.user_id)
    }

    const { error: delErr } = await db.from('team_members').delete().eq('id', id).eq('owner_id', user.userId)
    if (delErr) return failed('delete', delErr.message)
    await audit(req, user, { action: 'delete', entity_type: 'team', entity_id: id, summary: member.email, before: { email: member.email, role: member.role, status: member.status } })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
