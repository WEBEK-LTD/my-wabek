import type { NextApiRequest, NextApiResponse } from 'next'
import { requirePortalSession, sendError, logActivity } from '@/lib/portal/server'
import { loadProfile } from '@/lib/portal/data'
import { recordConsent } from '@/lib/portal/adapters'

/** PATCH /api/public/portal/:slug/profile { name?, email?, marketing? } — the customer's own details and consent. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') { res.setHeader('Allow', 'PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  if (!ctx.portal.sections.profile) return res.status(404).json({ error: 'Not found' })
  const b = (req.body || {}) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  if (b.name !== undefined) {
    const n = String(b.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120)
    if (!n) return res.status(400).json({ error: 'Name required', code: 'invalid', field: 'name' })
    patch.name = n
  }
  if (b.email !== undefined) {
    const e = String(b.email ?? '').trim().slice(0, 200)
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return res.status(400).json({ error: 'Invalid email', code: 'invalid', field: 'email' })
    patch.email = e || null
  }
  try {
    const before = await loadProfile(ctx.db, ctx.scope)
    if (!before) return res.status(404).json({ error: 'Not found' })
    if (Object.keys(patch).length) {
      const { error } = await ctx.db.from('contacts').update(patch).eq('user_id', ctx.scope.userId).eq('id', ctx.scope.contactId)
      if (error) throw error
      await logActivity(ctx.db, ctx.scope.userId, ctx.scope.contactId, 'profile_updated', { fields: Object.keys(patch) })
    }
    if (typeof b.marketing === 'boolean' && b.marketing === before.opted_out) {
      await recordConsent({ userId: ctx.scope.userId, contactId: ctx.scope.contactId, phone: ctx.scope.phone, marketing: b.marketing, source: 'portal' })
      await logActivity(ctx.db, ctx.scope.userId, ctx.scope.contactId, 'consent_changed', { marketing: b.marketing })
    }
    return res.status(200).json({ profile: await loadProfile(ctx.db, ctx.scope) })
  } catch (e) {
    return sendError(res, e)
  }
}
