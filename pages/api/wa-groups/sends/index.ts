import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { MAX_GROUPS_PER_SEND, cleanSendInput, dailyCap, remainingToday } from '@/lib/wa-groups/core'
import { advanceSendJob, recordGroupFailures, usableInstance, usedToday } from '@/lib/wa-groups/server'
import { UUID_RE } from '@/lib/wa-groups/api'

const COLS = 'id, instance_id, created_by, text, media_url, media_type, group_ids, results, status, total, sent_count, failed_count, next_at, error, finished_at, created_at'

// GET  /api/wa-groups/sends?instance_id= — recent sends to groups (newest first).
// POST /api/wa-groups/sends { instance_id, group_ids[], text, media_url?, … } — one message to
//      several groups, sent one group at a time 8–15 s apart (runner: /api/wa-groups/run-jobs),
//      within the number's daily group cap.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups' })
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, req.query.instance_id)
      if (!inst) return res.status(200).json({ sends: [] })
      const { data, error } = await ctx.db.from('wa_group_sends').select(COLS)
        .eq('user_id', ctx.ownerId).eq('instance_id', inst.id).order('created_at', { ascending: false }).limit(30)
      if (error) return chDbError(res, error, 'list sends')
      return res.status(200).json({ sends: data || [] })
    }
    const b = (req.body || {}) as Record<string, unknown>
    const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, b.instance_id)
    if (!inst) return res.status(404).json({ error: 'Number not found', code: 'instance_not_found' })
    if (inst.status !== 'connected') return res.status(409).json({ error: 'This number is not connected', code: 'not_connected' })
    const input = cleanSendInput(b)
    if ('error' in input) return res.status(400).json({ error: input.error, code: input.error })
    const ids = Array.isArray(b.group_ids) ? Array.from(new Set(b.group_ids.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))) : []
    if (!ids.length) return res.status(400).json({ error: 'Choose at least one group', code: 'groups_required' })
    if (ids.length > MAX_GROUPS_PER_SEND) return res.status(400).json({ error: `At most ${MAX_GROUPS_PER_SEND} groups per send`, code: 'too_many_groups' })
    const { data: groups, error: gErr } = await ctx.db.from('wa_groups').select('id, announce, is_admin, left_at')
      .eq('user_id', ctx.ownerId).eq('instance_id', inst.id).in('id', ids)
    if (gErr) return chDbError(res, gErr, 'send groups')
    const usable = (groups || []).filter(g => !g.left_at && (!g.announce || g.is_admin)).map(g => g.id as string)
    // Message logs: groups skipped up front (left, admins-only) are logged as failed targets.
    const skippedRows = (sendId: string | null) => (groups || []).filter(g => !usable.includes(g.id as string)).map(g => ({
      userId: ctx.ownerId, groupId: g.id as string, instanceId: inst.id, input, sentBy: ctx.actorId, sendId,
      error: g.left_at ? 'not_in_group' : 'admins_only',
    }))
    if (!usable.length) {
      await recordGroupFailures(ctx.db, skippedRows(null))
      return res.status(400).json({ error: 'None of these groups accept messages from this number', code: 'no_usable_groups' })
    }
    const left = remainingToday(dailyCap(), await usedToday(ctx.db, inst.id))
    if (left <= 0) return res.status(429).json({ error: 'Daily group limit reached for this number', code: 'daily_cap' })
    const ordered = ids.filter(id => usable.includes(id))
    const { data: job, error } = await ctx.db.from('wa_group_sends').insert({
      user_id: ctx.ownerId, instance_id: inst.id, created_by: ctx.actorId, ...input, group_ids: ordered, total: ordered.length,
    }).select(COLS).single()
    if (error) return chDbError(res, error, 'create send')
    await recordGroupFailures(ctx.db, skippedRows(job.id as string))
    // Start right away; the runner continues every minute.
    await advanceSendJob(ctx.db, job.id as string, Date.now() + 6000).catch(e => console.error('[wa-groups] first step failed:', (e as Error)?.message))
    const { data: fresh } = await ctx.db.from('wa_group_sends').select(COLS).eq('id', job.id).maybeSingle()
    return res.status(201).json({ send: fresh || job, skipped: ids.length - ordered.length, over_cap: Math.max(0, ordered.length - left) })
  } catch (e) {
    return chDbError(res, e, 'sends')
  }
}
