import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getClientIp } from '@/lib/middleware'
import { loadSeoConfig } from '@/lib/seo/server'
import { requestOrigin } from '@/lib/seo/fetch-page'
import { parseFixSpec } from '@/lib/seo/doctor/fixes'
import { applyFix, applySafeFixes, currentJob, listSafeFixes, loadDoctorState, previewFix, startJob, stepJob, undoFix, DOCTOR_KEYS } from '@/lib/seo/doctor/store'
import { supabaseAdmin } from '@/lib/supabase'

/**
 * SEO Doctor (admin only).
 *
 * GET                       last scan, score history, fix history, scan in progress
 * POST { action: 'start', base?: 'site' | 'current', force? }   start a scan (or resume the running one)
 * POST { action: 'step' }   crawl the next pages / finish the scan (call until `progress` is null)
 * POST { action: 'cancel' } stop the scan in progress
 * POST { action: 'preview', fix, ai? }    before/after of a fix (AI text for page titles/descriptions)
 * POST { action: 'apply', fix, values?, issueId?, check? }
 * POST { action: 'preview_safe' }         what 'apply_safe' would change now
 * POST { action: 'apply_safe' }           every safe fix of the last scan that is still needed
 * POST { action: 'undo', id, force? }
 */
export const config = { maxDuration: 26, api: { bodyParser: { sizeLimit: '1mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  try {
    if (req.method === 'GET') return res.status(200).json(await loadDoctorState())
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      return res.status(405).json({ error: 'Method not allowed' })
    }
    const b = req.body || {}
    const ip = getClientIp(req)
    switch (b.action) {
      case 'start': {
        const cfg = await loadSeoConfig()
        const origin = b.base === 'current' ? requestOrigin(req) : cfg.siteUrl
        if (!origin) return res.status(400).json({ error: 'Invalid URL' })
        const { job, resumed } = await startJob('manual', origin, { force: !!b.force })
        return res.status(200).json({ resumed, progress: { id: job.id, total: job.targets.length, done: job.cursor, finishing: false, startedAt: job.startedAt, trigger: job.trigger } })
      }
      case 'step':
        return res.status(200).json(await stepJob(18000))
      case 'cancel': {
        const job = await currentJob()
        if (job) await supabaseAdmin().from('system_settings').upsert({ key: DOCTOR_KEYS.job, value: { ...job, done: true, records: [], linkTable: [] }, updated_at: new Date().toISOString() }, { onConflict: 'key' })
        return res.status(200).json({ success: true })
      }
      case 'preview': {
        const spec = parseFixSpec(b.fix)
        if (!spec) return res.status(400).json({ error: 'Invalid fix' })
        return res.status(200).json(await previewFix(spec, { useAi: b.ai !== false }))
      }
      case 'apply': {
        const spec = parseFixSpec(b.fix)
        if (!spec) return res.status(400).json({ error: 'Invalid fix' })
        const values = b.values && typeof b.values === 'object' ? {
          ...(typeof b.values.title === 'string' ? { title: b.values.title.trim().slice(0, 200) } : {}),
          ...(typeof b.values.description === 'string' ? { description: b.values.description.trim().slice(0, 400) } : {}),
        } : undefined
        const r = await applyFix({
          spec, values, actor: admin.userId, ip,
          issueId: typeof b.issueId === 'string' ? b.issueId.slice(0, 600) : null,
          check: typeof b.check === 'string' ? b.check.slice(0, 60) : null,
        })
        if (r.plan.error) return res.status(400).json({ error: r.plan.error, code: 'fix_invalid' })
        return res.status(200).json({ entry: r.entry || null, noop: !!r.plan.noop })
      }
      case 'preview_safe':
        return res.status(200).json(await listSafeFixes())
      case 'apply_safe':
        return res.status(200).json(await applySafeFixes(admin.userId, ip))
      case 'undo': {
        if (typeof b.id !== 'string') return res.status(400).json({ error: 'id required' })
        const r = await undoFix(b.id, admin.userId, ip, !!b.force)
        if (!r.ok && r.conflicts) return res.status(409).json({ error: 'Changed since the fix', code: 'undo_conflict', conflicts: r.conflicts })
        if (!r.ok) return res.status(404).json({ error: 'Not found' })
        return res.status(200).json({ success: true })
      }
      default:
        return res.status(400).json({ error: 'Invalid action' })
    }
  } catch (e) {
    console.error('[seo doctor] failed:', (e as Error).message)
    return res.status(500).json({ error: 'SEO Doctor failed' })
  }
}
