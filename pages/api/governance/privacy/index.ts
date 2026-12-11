import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, requireGov, str } from '@/lib/governance/server'
import { loadGov, saveGov } from '@/lib/governance/settings'
import { PRIVACY_LAWS } from '@/lib/governance/privacy-logic'
import { auditChange } from '@/lib/governance/audit'

/**
 * GET /api/governance/privacy → { settings, stats: { granted_30d, withdrawn_30d, requests_30d }, can_export }
 * PUT /api/governance/privacy { privacy_laws?, consent_text?, dsr_contact_email? }   (owner / team admin)
 * Plan allow_privacy_center (Starter).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', adminOnly: req.method === 'PUT', methods: ['GET', 'PUT'] })
  if (!c) return
  try {
    if (req.method === 'PUT') {
      const b = bodyOf(req)
      const patch: Record<string, unknown> = {}
      if (b.privacy_laws !== undefined) {
        if (!Array.isArray(b.privacy_laws) || b.privacy_laws.some(l => !(PRIVACY_LAWS as readonly string[]).includes(String(l)))) return res.status(400).json({ error: 'Invalid law', code: 'invalid_law' })
        patch.privacy_laws = [...new Set(b.privacy_laws.map(String))]
      }
      if (b.consent_text !== undefined) patch.consent_text = str(b.consent_text, 2000)
      if (b.dsr_contact_email !== undefined) {
        const e = str(b.dsr_contact_email, 254)
        if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
        patch.dsr_contact_email = e
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
      const before = (await loadGov(c.ownerId, { fresh: true })).raw
      const s = await saveGov(c.ownerId, patch)
      await auditChange(req, c.user, 'settings', 'privacy', before as unknown as Record<string, unknown>, patch, { summary: 'privacy settings' })
      return res.status(200).json({ settings: { privacy_laws: s.privacy_laws, consent_text: s.consent_text, dsr_contact_email: s.dsr_contact_email } })
    }
    const db = supabaseAdmin()
    const since = new Date(Date.now() - 30 * 86400_000).toISOString()
    const [{ raw }, g, w, r] = await Promise.all([
      loadGov(c.ownerId, { fresh: true }),
      db.from('consent_records').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId).eq('status', 'granted').gte('created_at', since),
      db.from('consent_records').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId).eq('status', 'withdrawn').gte('created_at', since),
      db.from('privacy_requests').select('id', { count: 'exact', head: true }).eq('user_id', c.ownerId).gte('created_at', since),
    ])
    if (g.error) return govFail(res, 'privacy.stats', g.error)
    return res.status(200).json({
      settings: { privacy_laws: raw.privacy_laws, consent_text: raw.consent_text, dsr_contact_email: raw.dsr_contact_email },
      stats: { granted_30d: g.count || 0, withdrawn_30d: w.count || 0, requests_30d: r.count || 0 },
      can_export: c.plan.allow_audit_export,
      can_manage: !c.user.actualUserId || c.user.memberRole === 'admin',
    })
  } catch (e) {
    return govFail(res, 'privacy', e)
  }
}
