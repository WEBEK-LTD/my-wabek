import type { NextApiRequest, NextApiResponse } from 'next'
import { listPipelines } from '@/lib/crm/deals'
import { appBaseUrl, planAllows } from '@/lib/crm-support/server'
import { getUserPlan } from '@/lib/middleware'
import { check, countActiveForms, crmFieldDefs, embedOut, ensureEmbed, listInstances, NotMigrated, requireLeadCapture, sendError } from '@/lib/lead-capture/server'

// GET /api/lead-capture/overview — plan, embed settings (public key, button,
// chat widget), numbers, pipelines, CRM custom fields and 30-day numbers for
// the lead-capture pages. Answers even when the plan has none of the features
// (the page shows the upgrade screen).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res)
  if (!ctx) return
  const { db, userId, plan } = ctx
  const anyFeature = plan.features.allow_lead_forms || plan.features.allow_wa_button || plan.features.allow_chat_widget
  if (!anyFeature) return res.status(200).json({ plan, migrated: true })
  try {
    let embed
    try {
      embed = await ensureEmbed(db, userId)
    } catch (e) {
      if (e instanceof NotMigrated) return res.status(200).json({ plan, migrated: false })
      throw e
    }
    const since = new Date(Date.now() - 30 * 86400_000).toISOString()
    const events = (kind: string) => db.from('site_embed_events').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', kind).gte('created_at', since)
    const [instances, defs, activeForms, subs, clicks, opens, handoffs, pipelines, rawPlan] = await Promise.all([
      listInstances(db, userId),
      crmFieldDefs(db, userId),
      countActiveForms(db, userId),
      db.from('lead_form_submissions').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since),
      events('button_click'), events('chat_open'), events('chat_handoff'),
      listPipelines(userId).catch(() => []),
      getUserPlan(userId).catch(() => null),
    ])
    check(subs)
    return res.status(200).json({
      plan, migrated: true,
      embed: embedOut(embed),
      script_url: `${appBaseUrl()}/embed/wabek.js`,
      instances,
      pipelines: pipelines.map(p => ({ id: p.id, name: p.name, is_default: !!p.is_default, stages: (p.stages || []).map(s => ({ id: s.id, name: s.name })) })),
      crm_fields: defs.map(d => ({ key: d.key, label: d.label || d.key, type: d.type, options: Array.isArray(d.options) ? d.options : [] })),
      forms_active: activeForms,
      kb_allowed: planAllows(rawPlan, 'allow_knowledge_base'),
      stats: { submissions: subs.count || 0, button_clicks: clicks.count || 0, chat_opens: opens.count || 0, handoffs: handoffs.count || 0 },
    })
  } catch (e) {
    return sendError(res, e)
  }
}
