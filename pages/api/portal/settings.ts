import type { NextApiRequest, NextApiResponse } from 'next'
import { parseSettingsInput } from '@/lib/portal/core'
import { codeProblem, loadSettings, NotMigrated, planLocked, portalUrl, requirePortalAdmin, sendError, check } from '@/lib/portal/server'
import { effectiveSections, parseSections } from '@/lib/portal/core'

/**
 * GET /api/portal/settings — portal settings, plan access, public link, numbers, stats.
 * PUT /api/portal/settings — save (portal: edit). Enabling needs a link name (slug) and the plan.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!['GET', 'PUT'].includes(String(req.method))) { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalAdmin(req, res)
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'GET') {
      let settings
      try {
        settings = await loadSettings(db, userId)
      } catch (e) {
        if (e instanceof NotMigrated) return res.status(200).json({ access: { allowed: ctx.allowed }, migrated: false })
        throw e
      }
      const since = new Date(Date.now() - 30 * 86400_000).toISOString()
      const [{ data: instances }, active, logins, problem] = await Promise.all([
        db.from('whatsapp_instances').select('id, display_name, phone_number, instance_type, status').eq('user_id', userId).order('created_at', { ascending: true }),
        db.from('portal_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('revoked_at', null).gt('expires_at', new Date().toISOString()),
        db.from('portal_activity').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', 'login').gte('created_at', since),
        codeProblem(db, userId),
      ])
      return res.status(200).json({
        access: { allowed: ctx.allowed }, migrated: true, settings,
        available_sections: effectiveSections(parseSections(null), ctx.plan),
        portal_url: settings.slug ? portalUrl(settings.slug) : null,
        instances: instances || [],
        stats: { active_sessions: active.count || 0, logins_30d: logins.count || 0 },
        code_problem: problem,
      })
    }
    if (!ctx.allowed) return planLocked(res)
    const parsed = parseSettingsInput((req.body || {}) as Record<string, unknown>)
    if (!parsed.ok) return res.status(400).json({ error: 'Invalid settings', code: 'invalid', errors: parsed.errors })
    const patch = parsed.patch
    const current = await loadSettings(db, userId)
    const next = { ...current, ...patch }
    if (next.enabled && !next.slug) return res.status(400).json({ error: 'Choose a link name before turning the portal on', code: 'slug_required', errors: [{ field: 'slug', code: 'required' }] })
    if (patch.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id').eq('user_id', userId).eq('id', patch.instance_id).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Unknown number', code: 'invalid', errors: [{ field: 'instance_id', code: 'invalid' }] })
    }
    const row = { ...patch, user_id: userId, updated_at: new Date().toISOString() }
    const r = await db.from('portal_settings').upsert(row, { onConflict: 'user_id' }).select('*').single()
    if (r.error && (r.error as { code?: string }).code === '23505') return res.status(409).json({ error: 'This link name is taken', code: 'slug_taken', errors: [{ field: 'slug', code: 'taken' }] })
    check(r)
    const settings = await loadSettings(db, userId)
    return res.status(200).json({ settings, portal_url: settings.slug ? portalUrl(settings.slug) : null })
  } catch (e) {
    return sendError(res, e)
  }
}
