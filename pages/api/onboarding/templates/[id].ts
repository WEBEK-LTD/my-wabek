import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { logAction } from '@/lib/middleware'
import { PACKS, packLang, packSummary } from '@/lib/onboarding/packs'
import { isPackId } from '@/lib/onboarding/packs/types'
import { requireOnboardingFeature } from '@/lib/onboarding/plan'
import { PackError, applyPack, previewPack, uninstallPack } from '@/lib/onboarding/apply'

// GET    /api/onboarding/templates/{id}?lang= → preview: what apply would create / find / skip
// POST   /api/onboarding/templates/{id} { lang } → apply (idempotent)
// DELETE /api/onboarding/templates/{id} → uninstall (keeps user data)
// Writes: account owner or team admin (MemberArea 'onboarding' has no edit group).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'onboarding')
  if (!user) return
  const id = String(req.query.id || '')
  if (!isPackId(id)) return res.status(404).json({ error: 'Template not found', code: 'not_found' })
  const pack = PACKS[id]
  if (!(await requireOnboardingFeature(res, user.userId, 'allow_industry_templates'))) return
  try {
    if (req.method === 'GET') {
      const lang = packLang(req.query.lang)
      const preview = await previewPack(user.userId, pack, lang)
      return res.status(200).json({ pack: packSummary(pack, lang), ...preview })
    }
    if (req.method === 'POST') {
      const lang = packLang(req.body?.lang)
      const result = await applyPack(user.userId, user.actualUserId || user.userId, pack, lang)
      await logAction({ userId: user.userId, action: 'template_pack_applied', resource: 'template_pack_installs', details: { pack: id, lang, ...result.summary } })
      return res.status(200).json(result)
    }
    const result = await uninstallPack(user.userId, id)
    await logAction({ userId: user.userId, action: 'template_pack_uninstalled', resource: 'template_pack_installs', details: { pack: id, removed: result.removed.length, kept: result.kept.length } })
    return res.status(200).json(result)
  } catch (e) {
    if (e instanceof PackError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[onboarding/templates] error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not update the template', code: 'error' })
  }
}
