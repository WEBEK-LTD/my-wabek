import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requirePortalAdmin, revokeCustomerSessions, revokeSession, sendError, NotMigrated } from '@/lib/portal/server'
import { applyContactAccess, innerContact, outOfScope, recordAccess } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET    /api/portal/activity — recent portal activity + signed-in customers (those the person may see).
 * DELETE /api/portal/activity?session_id=… | ?contact_id=… — sign a customer out of the portal (portal: edit).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!['GET', 'DELETE'].includes(String(req.method))) { res.setHeader('Allow', 'GET, DELETE'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalAdmin(req, res)
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'DELETE') {
      const sid = String(req.query.session_id || ''), cid = String(req.query.contact_id || '')
      if (UUID_RE.test(sid)) {
        const { data: s } = await db.from('portal_sessions').select('contact_id').eq('user_id', userId).eq('id', sid).maybeSingle()
        if (s && await outOfScope(ctx.user, 'contact', s.contact_id)) return res.status(404).json({ error: 'Not found' })
        await revokeSession(db, userId, sid)
        return res.status(200).json({ ok: true })
      }
      if (UUID_RE.test(cid) && await outOfScope(ctx.user, 'contact', cid)) return res.status(404).json({ error: 'Not found' })
      if (UUID_RE.test(cid)) return res.status(200).json({ ok: true, revoked: await revokeCustomerSessions(db, userId, { contactId: cid }) })
      return res.status(400).json({ error: 'session_id or contact_id required' })
    }
    const access = await recordAccess(ctx.user)
    let activity, sessions
    try {
      activity = (check(await applyContactAccess(db.from('portal_activity').select(innerContact('id, contact_id, kind, meta, created_at', access)).eq('user_id', userId), access)
        .order('created_at', { ascending: false }).limit(50)) || []) as unknown as { contact_id: string | null }[]
      sessions = (check(await applyContactAccess(db.from('portal_sessions').select(innerContact('id, contact_id, phone, created_at, last_seen_at, expires_at, user_agent', access))
        .eq('user_id', userId).is('revoked_at', null).gt('expires_at', new Date().toISOString()), access).order('last_seen_at', { ascending: false }).limit(100)) || []) as unknown as { contact_id: string }[]
    } catch (e) {
      if (e instanceof NotMigrated) return res.status(200).json({ migrated: false, activity: [], sessions: [] })
      throw e
    }
    const ids = Array.from(new Set([...activity.map(a => a.contact_id), ...sessions.map(s => s.contact_id)].filter(Boolean))) as string[]
    const { data: contacts } = ids.length ? await db.from('contacts').select('id, name, phone').eq('user_id', userId).in('id', ids) : { data: [] }
    const who = new Map((contacts || []).map((c: { id: string; name: string | null; phone: string }) => [c.id, { name: c.name, phone: c.phone }]))
    return res.status(200).json({
      migrated: true,
      activity: activity.map(a => ({ ...a, contact: a.contact_id ? who.get(a.contact_id) || null : null })),
      sessions: sessions.map(s => ({ ...s, contact: who.get(s.contact_id) || null })),
    })
  } catch (e) {
    return sendError(res, e)
  }
}
