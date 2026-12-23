import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, qstr } from '@/lib/crm-automation/server'
import { memberCan } from '@/lib/auth'
import { escapeFilterValue } from '@/lib/security'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

// GET /api/team-chat/refs?q= — conversations (inbox access) and deals (CRM access) to link in a message
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  const { db, ownerId } = ctx
  const q = qstr(req.query.q).trim().slice(0, 60)
  if (q.length < 2) return res.status(200).json({ items: [] })
  try {
    const items: { type: string; id: string; label: string; sub: string | null }[] = []
    const access = await recordAccess(ctx.user)
    const term = `%${escapeFilterValue(q)}%`
    if (memberCan(ctx.user, 'inbox', 'GET')) {
      const { data: contacts } = await applyAccess(db.from('contacts').select('id, name, phone').eq('user_id', ownerId), access, 'contact').or(`name.ilike.${term},phone.ilike.${term}`).limit(8)
      // A conversation is linked by its contact id (the inbox opens /dashboard/chat?contact=…).
      for (const c of contacts || []) items.push({ type: 'conversation', id: c.id as string, label: (c.name as string) || `+${c.phone}`, sub: `+${c.phone}` })
    }
    if (memberCan(ctx.user, 'crm', 'GET')) {
      const { data: deals } = await applyAccess(db.from('crm_deals').select('id, title, value, currency, status').eq('user_id', ownerId), access, 'deal').ilike('title', term).order('updated_at', { ascending: false }).limit(8)
      for (const d of deals || []) items.push({ type: 'deal', id: d.id as string, label: d.title as string, sub: `${Number(d.value).toLocaleString('en-US')} ${d.currency}` })
    }
    return res.status(200).json({ items })
  } catch (e) {
    return autoDbError(res, e, 'team chat refs')
  }
}
