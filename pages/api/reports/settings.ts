import { isCurrencyCode } from '@/lib/currencies'
import type { NextApiRequest, NextApiResponse } from 'next'
import { resolveProvider } from '@/lib/wa-smart-send'
import { allow, check, getSettings, isManager, isUuid, requireReports, sendError, str } from '@/lib/reports/server'

const TPL = /^[a-z0-9_]{1,512}$/
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/**
 * GET /api/reports/settings   account report settings + the numbers that can send
 * PUT /api/reports/settings   { report_currency?, instance_id?, weekly_template_name?, weekly_template_lang?,
 *                               brief_template_name?, brief_template_lang?, unanswered_after_min?, hot_lead_score? }  (owner / admin)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT'])) return
  const ctx = await requireReports(req, res, null)
  if (!ctx) return
  try {
    if (req.method === 'PUT') {
      if (!isManager(ctx)) return res.status(403).json({ error: 'Only the owner or an admin can change report settings', code: 'member_forbidden' })
      const b = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = {}
      const errors: string[] = []
      if ('report_currency' in b) { const c = str(b.report_currency, 3).toUpperCase(); if (c && !isCurrencyCode(c)) errors.push('report_currency'); else patch.report_currency = c || null }
      if ('instance_id' in b) {
        if (b.instance_id && !isUuid(b.instance_id)) errors.push('instance_id')
        else if (b.instance_id) {
          const inst = check(await ctx.db.from('whatsapp_instances').select('id').eq('id', b.instance_id).eq('user_id', ctx.ownerId).maybeSingle())
          if (!inst) errors.push('instance_id'); else patch.instance_id = b.instance_id
        } else patch.instance_id = null
      }
      for (const k of ['weekly_template_name', 'brief_template_name']) if (k in b) { const v = str(b[k], 512).toLowerCase(); if (v && !TPL.test(v)) errors.push(k); else patch[k] = v || null }
      for (const k of ['weekly_template_lang', 'brief_template_lang']) if (k in b) { const v = str(b[k], 15); if (v && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(v)) errors.push(k); else patch[k] = v || null }
      if ('unanswered_after_min' in b) { const n = int(b.unanswered_after_min, 5, 10080); if (n === null) errors.push('unanswered_after_min'); else patch.unanswered_after_min = n }
      if ('hot_lead_score' in b) { const n = int(b.hot_lead_score, 1, 100); if (n === null) errors.push('hot_lead_score'); else patch.hot_lead_score = n }
      if (errors.length) return res.status(400).json({ error: 'Invalid settings', code: 'invalid_settings', fields: errors })
      check(await ctx.db.from('report_settings').upsert({ user_id: ctx.ownerId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
    }
    const [settings, inst, cs] = await Promise.all([
      getSettings(ctx.db, ctx.ownerId),
      ctx.db.from('whatsapp_instances').select('id, display_name, phone_number, instance_type, type, status').eq('user_id', ctx.ownerId).order('created_at'),
      ctx.db.from('commerce_settings').select('base_currency, fx_rates, fx_updated_at').eq('user_id', ctx.ownerId).maybeSingle(),
    ])
    return res.status(200).json({
      settings, can_edit: isManager(ctx),
      instances: (inst.data || []).map(i => ({ id: i.id, name: i.display_name || i.phone_number || '—', phone: i.phone_number, cloud: resolveProvider(i) === 'cloud_api', status: i.status })),
      commerce: { base_currency: cs.data?.base_currency || null, currencies: Object.keys((cs.data?.fx_rates as Record<string, unknown>) || {}), fx_updated_at: cs.data?.fx_updated_at || null },
      access: ctx.access,
    })
  } catch (e) { return sendError(res, e) }
}
