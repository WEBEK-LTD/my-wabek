import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError } from '@/lib/extension/server'

/**
 * GET    /api/extension/me — who the extension acts as + what they may do.
 * DELETE /api/extension/me — unpair this browser (the extension's "Sign out").
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireExtension(req, res)
  if (!ctx) return
  try {
    if (req.method === 'GET') {
      const [{ data: owner }, { data: brand }] = await Promise.all([
        ctx.db.from('users').select('name').eq('id', ctx.ownerId).maybeSingle(),
        ctx.db.from('portal_settings').select('business_name').eq('user_id', ctx.ownerId).maybeSingle(),
      ])
      const name = (brand as { business_name?: string | null } | null)?.business_name || (owner as { name?: string | null } | null)?.name || null
      return res.status(200).json({
        person: { name: ctx.actor.name, email: ctx.actor.email, role: ctx.actor.isMember ? ctx.actor.role : 'owner' },
        account: { name },
        can: {
          contacts: ctx.can('contacts', 'view'), contacts_edit: ctx.can('contacts', 'edit'),
          crm: ctx.can('crm', 'view'), crm_edit: ctx.can('crm', 'edit'), inbox: ctx.can('inbox', 'view'),
        },
      })
    }
    if (req.method === 'DELETE') {
      await ctx.db.from('extension_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', ctx.sessionId).eq('user_id', ctx.ownerId)
      return res.status(200).json({ ok: true })
    }
    res.setHeader('Allow', 'GET, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
