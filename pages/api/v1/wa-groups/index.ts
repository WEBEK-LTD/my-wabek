import type { NextApiRequest, NextApiResponse } from 'next'
import { v1GroupsDbError, v1WaGroups } from '@/lib/wa-groups/api-v1'
import { parseGroupListQuery, publicGroup } from '@/lib/wa-groups/api-v1-core'
import { GROUP_COLS } from '@/lib/wa-groups/api'
import { dailyCap } from '@/lib/wa-groups/core'
import { waWebInstances } from '@/lib/wa-groups/server'

// GET /api/v1/wa-groups — WhatsApp groups of the account's WhatsApp Web numbers
// (as last synced from the dashboard), most recent activity first.
// Query: instance_id, include_left=1, q (subject contains), page, limit (≤ 100).
// Permission: contacts:read. Plan: allow_wa_groups.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1WaGroups(req, res, { permission: 'contacts:read', methods: ['GET'] })
  if (!g) return
  const f = parseGroupListQuery(req.query)
  const empty = { page: f.page, limit: f.limit, total: 0, has_more: false }
  try {
    const instances = await waWebInstances(g.db, g.ownerId, g.actorId)
    const ids = f.instanceId ? instances.filter(i => i.id === f.instanceId).map(i => i.id) : instances.map(i => i.id)
    const base = { instances: instances.map(i => ({ id: i.id, phone_number: i.phone_number, name: i.display_name, status: i.status })), daily_cap: dailyCap() }
    if (!ids.length) return res.status(200).json({ ...base, groups: [], pagination: empty })
    let q = g.db.from('wa_groups').select(GROUP_COLS, { count: 'exact' }).eq('user_id', g.ownerId).in('instance_id', ids)
    if (!f.includeLeft) q = q.is('left_at', null)
    if (f.q) q = q.ilike('subject', `%${f.q}%`)
    const { data, count, error } = await q
      .order('last_message_at', { ascending: false, nullsFirst: false }).order('subject', { ascending: true })
      .range((f.page - 1) * f.limit, f.page * f.limit - 1)
    if (error) throw error
    const total = count || 0
    return res.status(200).json({
      ...base,
      groups: (data || []).map(r => publicGroup(r as Record<string, unknown>)),
      pagination: { page: f.page, limit: f.limit, total, has_more: f.page * f.limit < total },
    })
  } catch (e) { return v1GroupsDbError(res, e, 'list groups') }
}
