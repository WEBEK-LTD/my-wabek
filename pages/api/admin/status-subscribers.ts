import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { totalPastEnd } from '@/lib/contacts-query'

const PAGE = 50

/** GET ?page=1 — subscribers of the status page, newest first, with how many are confirmed (only those get e-mails). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1)

  const [list, confirmed] = await Promise.all([
    db.from('status_subscribers').select('id, type, value, language, created_at, confirmed_at', { count: 'exact' })
      .order('created_at', { ascending: false }).order('id').range((page - 1) * PAGE, page * PAGE - 1),
    db.from('status_subscribers').select('id', { count: 'exact', head: true }).eq('type', 'email').not('confirmed_at', 'is', null),
  ])
  const past = list.error ? totalPastEnd(list.error) : null
  if ((list.error && past === null) || confirmed.error) {
    console.error('[admin/status-subscribers] load failed:', (list.error || confirmed.error)?.message)
    return res.status(500).json({ error: 'Failed to load subscribers' })
  }
  return res.status(200).json({ subscribers: list.data || [], total: past ?? list.count ?? 0, confirmed: confirmed.count || 0, page, pageSize: PAGE })
}
