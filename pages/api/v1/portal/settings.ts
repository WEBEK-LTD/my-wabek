import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/portal/v1'
import { parseSettingsInput } from '@/lib/portal/core'
import { check, loadSettings, portalUrl, sendError } from '@/lib/portal/server'

/**
 * GET   /api/v1/portal/settings — the portal settings and public link
 * PATCH /api/v1/portal/settings — change them (same fields and rules as the dashboard)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'OPTIONS'].includes(String(req.method))) { res.setHeader('Allow', 'GET, PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1Auth(req, res)
  if (!ctx) return
  try {
    const out = (s: Awaited<ReturnType<typeof loadSettings>>) => {
      const { user_id: _u, instance_id, ...rest } = s
      return { ...rest, instance_id, url: s.slug ? portalUrl(s.slug) : null }
    }
    if (req.method === 'GET') return res.status(200).json({ portal: out(await loadSettings(ctx.db, ctx.userId)) })
    const parsed = parseSettingsInput((req.body || {}) as Record<string, unknown>)
    if (!parsed.ok) return res.status(400).json({ error: 'Invalid settings', code: 'invalid', errors: parsed.errors })
    const next = { ...(await loadSettings(ctx.db, ctx.userId)), ...parsed.patch }
    if (next.enabled && !next.slug) return res.status(400).json({ error: 'Set a slug before enabling the portal', code: 'slug_required' })
    if (parsed.patch.instance_id) {
      const { data } = await ctx.db.from('whatsapp_instances').select('id').eq('user_id', ctx.userId).eq('id', parsed.patch.instance_id).maybeSingle()
      if (!data) return res.status(400).json({ error: 'Unknown instance_id', code: 'invalid', errors: [{ field: 'instance_id', code: 'invalid' }] })
    }
    const r = await ctx.db.from('portal_settings').upsert({ ...parsed.patch, user_id: ctx.userId, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }).select('user_id').single()
    if (r.error && (r.error as { code?: string }).code === '23505') return res.status(409).json({ error: 'This slug is taken', code: 'slug_taken' })
    check(r)
    return res.status(200).json({ portal: out(await loadSettings(ctx.db, ctx.userId)) })
  } catch (e) {
    return sendError(res, e)
  }
}
