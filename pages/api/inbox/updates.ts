/**
 * GET /api/inbox/updates?after=<ISO cursor>
 *
 * Authenticated replacement for the old anon-key Supabase Realtime
 * subscription in the live chat. Returns the owner's messages created after
 * the cursor (with a small overlap so late-committing rows are not missed —
 * clients de-duplicate by id), restricted to the inboxes and conversations
 * the acting team member may see.
 *
 * Call without `after` to obtain an initial server-side cursor.
 */
import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances } from '@/lib/inbox-access'
import { readableMessages, recordAccess, threadRowsInScope } from '@/lib/governance/scope'

const OVERLAP_MS = 15000
const MAX_ROWS = 200
const MAX_LOOKBACK_MS = 60 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Optional `status_ids=<id>,<id>…` (≤ 50 message ids): the current status of
 * those messages is returned as `statuses` — lets the chat follow
 * sent → delivered → read without a second poll.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end()
  // Members whose inbox level is 'none' get nothing (403).
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  res.setHeader('Cache-Control', 'no-store')
  const db = supabaseAdmin()
  const ownerId = user.userId
  const now = Date.now()

  const [allowed, access] = await Promise.all([getAllowedInstances(db, user.actualUserId || user.userId, ownerId), recordAccess(user)])

  const statusIds = await readableMessages(access, (typeof req.query.status_ids === 'string' ? req.query.status_ids.split(',') : [])
    .filter(id => UUID_RE.test(id)).slice(0, 50))
  let statuses: { id: string; status: string; wa_message_id: string | null }[] = []
  if (statusIds.length) {
    let sq = db.from('messages').select('id, status, wa_message_id').eq('user_id', ownerId).in('id', statusIds)
    if (allowed) sq = sq.in('instance_id', allowed)
    const { data } = await sq
    statuses = (data || []) as typeof statuses
  }

  const afterRaw = typeof req.query.after === 'string' ? req.query.after : ''
  const afterMs = afterRaw ? Date.parse(afterRaw) : NaN
  if (!afterRaw || Number.isNaN(afterMs)) {
    return res.status(200).json({ messages: [], cursor: new Date(now).toISOString(), statuses })
  }

  // Never scan further back than an hour, whatever the client sends
  const since = new Date(Math.max(afterMs - OVERLAP_MS, now - MAX_LOOKBACK_MS)).toISOString()

  // Keep the server's microsecond-precision timestamp when it's well-formed
  const afterIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(afterRaw)
    ? afterRaw
    : new Date(afterMs).toISOString()
  const base = () => {
    let q = db.from('messages').select('*').eq('user_id', ownerId)
    if (allowed) q = q.in('instance_id', allowed)
    return q
  }

  // New rows after the cursor (these advance the cursor) + rows that landed
  // just before it (late commits; re-sent, de-duplicated client-side).
  const [fresh, late] = await Promise.all([
    base().gt('created_at', afterIso).order('created_at', { ascending: true }).limit(MAX_ROWS),
    base().gt('created_at', since).lte('created_at', afterIso).order('created_at', { ascending: true }).limit(100),
  ])
  if (fresh.error || late.error) {
    console.error('[inbox/updates] error:', fresh.error?.message || late.error?.message)
    return res.status(500).json({ error: 'Failed to load updates' })
  }

  const freshRows = fresh.data || []
  const messages = await threadRowsInScope(access, [...(late.data || []), ...freshRows])
  const cursor = freshRows.length ? freshRows[freshRows.length - 1].created_at : afterIso

  return res.status(200).json({ messages, cursor, statuses })
}
