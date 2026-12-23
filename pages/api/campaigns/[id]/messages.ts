import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { escapeFilterValue } from '@/lib/security'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * Campaign report data.
 *
 *   GET /api/campaigns/:id/messages?summary=1
 *     → { counts: { total, pending, sent, delivered, read, failed }, reasons: [{ reason, code, count }] }
 *     Counted in SQL (no row download, no 1000-row cap).
 *
 *   GET /api/campaigns/:id/messages?status=all|sent|delivered|read|failed|pending&q=&limit=50&offset=0
 *     → { messages, total, limit, offset, limited }   one page of recipients, newest first
 *     `sent` = accepted (sent, delivered or read). limited: only the customers in the person's own lists.
 */
const STATUS_FILTERS: Record<string, string[] | null> = {
  all: null,
  sent: ['sent', 'delivered', 'read'],
  delivered: ['delivered'],
  read: ['read'],
  failed: ['failed'],
  pending: ['pending', 'waiting'],
}

type Db = ReturnType<typeof supabaseAdmin>

async function summary(db: Db, campaignId: string, userId: string) {
  const counts = { total: 0, pending: 0, sent: 0, delivered: 0, read: 0, failed: 0 }
  const add = (status: string | null, n: number) => {
    counts.total += n
    const s = String(status || 'sent')
    if (s === 'pending' || s === 'waiting') counts.pending += n
    else if (s === 'delivered') counts.delivered += n
    else if (s === 'read') counts.read += n
    else if (s === 'failed') counts.failed += n
    else counts.sent += n
  }

  // Grouped counts (migration 041), else one head count per status.
  const grouped = await db.rpc('campaign_message_summary', { p_campaign: campaignId, p_user: userId })
  if (!grouped.error) {
    for (const r of (grouped.data || []) as Array<{ status: string | null; n: number }>) add(r.status, Number(r.n) || 0)
  } else {
    if (!isMissingDbObject(grouped.error)) throw new Error(grouped.error.message)
    warnMissingOnce('campaign_message_summary()', grouped.error)
    const base = () => db.from('messages').select('id', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('user_id', userId)
    const [all, pending, delivered, read, failed] = await Promise.all([
      base(),
      base().in('status', ['pending', 'waiting']),
      base().eq('status', 'delivered'),
      base().eq('status', 'read'),
      base().eq('status', 'failed'),
    ])
    const err = [all, pending, delivered, read, failed].find(r => r.error)?.error
    if (err) throw new Error(err.message)
    counts.total = all.count || 0
    counts.pending = pending.count || 0
    counts.delivered = delivered.count || 0
    counts.read = read.count || 0
    counts.failed = failed.count || 0
    counts.sent = Math.max(0, counts.total - counts.pending - counts.delivered - counts.read - counts.failed)
  }

  // Failure reasons, most frequent first.
  let reasons: Array<{ reason: string | null; code: string | null; count: number }> = []
  const rr = await db.rpc('campaign_failure_reasons', { p_campaign: campaignId, p_user: userId, p_limit: 20 })
  if (!rr.error) {
    reasons = ((rr.data || []) as Array<{ reason: string | null; code: string | null; n: number }>).map(r => ({ reason: r.reason, code: r.code, count: Number(r.n) || 0 }))
  } else if (counts.failed > 0) {
    if (!isMissingDbObject(rr.error)) throw new Error(rr.error.message)
    // Before 041: group the newest 2,000 failures here.
    const { data } = await db.from('messages').select('meta').eq('campaign_id', campaignId).eq('user_id', userId)
      .eq('status', 'failed').order('created_at', { ascending: false }).limit(2000)
    const map = new Map<string, { reason: string | null; code: string | null; count: number }>()
    for (const m of data || []) {
      const meta = (m.meta || {}) as Record<string, unknown>
      const reason = (meta.error || meta.error_msg) ? String(meta.error || meta.error_msg) : null
      const code = (meta.code ?? meta.error_code) !== undefined && (meta.code ?? meta.error_code) !== null ? String(meta.code ?? meta.error_code) : null
      const key = `${code || ''}|${reason || ''}`
      const cur = map.get(key)
      if (cur) cur.count++
      else map.set(key, { reason, code, count: 1 })
    }
    reasons = Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 20)
  }
  return { counts, reasons }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'campaigns')
  if (!user) return
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Campaign id required' })
  const db = supabaseAdmin()

  const { data: campaign, error: cErr } = await db.from('campaigns').select('id').eq('id', id).eq('user_id', user.userId).maybeSingle()
  if (cErr) return res.status(500).json({ error: 'Failed to load campaign' })
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' })
  res.setHeader('Cache-Control', 'no-store')

  if (req.query.summary) {
    try {
      return res.status(200).json(await summary(db, id, user.userId))
    } catch (e) {
      console.error('[campaigns/messages] summary failed:', (e as Error).message)
      return res.status(500).json({ error: 'Failed to load the report' })
    }
  }

  const statusKey = typeof req.query.status === 'string' && req.query.status in STATUS_FILTERS ? req.query.status : 'all'
  const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50))
  const offset = Math.min(1_000_000, Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0))
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : ''

  const access = await recordAccess(user)
  let query = applyContactAccess(db.from('messages')
    .select(innerContact('id,wa_message_id,status,created_at,meta,contact_id,contacts(name,phone)', access), { count: 'exact' })
    .eq('campaign_id', id)
    .eq('user_id', user.userId), access)
  const statuses = STATUS_FILTERS[statusKey]
  if (statuses) query = query.in('status', statuses)

  if (q) {
    // Search by contact name / phone: matching contacts first (bounded), then their messages.
    const term = escapeFilterValue(q)
    const digits = q.replace(/[^0-9]/g, '')
    const ors = [`name.ilike.*${term}*`]
    if (digits.length >= 3) ors.push(`phone.ilike.*${digits}*`)
    const { data: matches, error: mErr } = await db.from('contacts').select('id').eq('user_id', user.userId).or(ors.join(',')).limit(500)
    if (mErr) return res.status(500).json({ error: 'Failed to search recipients' })
    const ids = (matches || []).map(c => c.id)
    if (!ids.length) return res.status(200).json({ messages: [], total: 0, limit, offset, limited: access.limited })
    query = query.in('contact_id', ids)
  }

  const { data, count, error } = await query.order('created_at', { ascending: false }).order('id').range(offset, offset + limit - 1)
  if (error) {
    console.error('[campaigns/messages] list failed:', error.message)
    return res.status(500).json({ error: 'Failed to load recipients' })
  }
  return res.status(200).json({ messages: data || [], total: count || 0, limit, offset, limited: access.limited })
}
