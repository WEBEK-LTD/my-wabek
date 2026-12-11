import type { NextApiRequest, NextApiResponse } from 'next'
import { logAction } from '@/lib/middleware'
import { PACKS, packLang, packSummary } from '@/lib/onboarding/packs'
import { isPackId } from '@/lib/onboarding/packs/types'
import { v1TemplatesAuth } from '@/lib/onboarding/api-v1'
import { PackError, applyPack, previewPack, uninstallPack } from '@/lib/onboarding/apply'

// GET    /api/v1/templates/{id}?lang= → preview (what apply would create / find / skip)
// POST   /api/v1/templates/{id} { lang } → apply (idempotent)
// DELETE /api/v1/templates/{id} → uninstall (removes only unused, unchanged items it created)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'DELETE', 'OPTIONS'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await v1TemplatesAuth(req, res)
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isPackId(id)) return res.status(404).json({ error: 'Template not found', code: 'not_found' })
  const pack = PACKS[id]
  try {
    if (req.method === 'GET') {
      const lang = packLang(req.query.lang)
      const p = await previewPack(ctx.userId, pack, lang)
      return res.status(200).json({ template: packSummary(pack, lang), items: p.items, summary: p.summary, install: p.install })
    }
    if (req.method === 'POST') {
      const lang = packLang(req.body?.lang)
      const r = await applyPack(ctx.userId, ctx.actorId, pack, lang)
      await logAction({ userId: ctx.userId, action: 'template_pack_applied', resource: 'template_pack_installs', details: { pack: id, lang, via: 'api', ...r.summary } })
      return res.status(200).json(r)
    }
    const r = await uninstallPack(ctx.userId, id)
    await logAction({ userId: ctx.userId, action: 'template_pack_uninstalled', resource: 'template_pack_installs', details: { pack: id, via: 'api' } })
    return res.status(200).json(r)
  } catch (e) {
    if (e instanceof PackError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[v1/templates] error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Internal error' })
  }
}
