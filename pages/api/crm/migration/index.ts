import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { defaultChecklist, quoteFor, validateRequest } from '@/lib/migration/service'
import { addEvent, customerView, dbError, hasAnnualPlan, loadSettings, migrationGate, planError } from '@/lib/migration/server'
import { notifyAdminsMigrationRequest } from '@/lib/migration/admin-notify'

// "We migrate you" (#130) — the account's migration projects.
//   GET            → { allowed, enabled, quote, gate, projects: [… + events + imports] }
//   POST { form }  → new project (status requested)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method === 'POST'
  const user = await requireMemberAccess(req, res, 'migration', { write })
  if (!user) return
  const db = supabaseAdmin()
  try {
    const [gate, settings, annual] = await Promise.all([migrationGate(db, user.userId), loadSettings(db), hasAnnualPlan(db, user.userId)])
    const quote = quoteFor(settings, annual)

    if (req.method === 'GET') {
      const { data: projects, error } = await db.from('migration_projects').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(20)
      if (error) throw error
      const ids = (projects || []).map(p => p.id)
      const [{ data: events }, { data: imports }] = ids.length
        ? await Promise.all([
          db.from('migration_project_events').select('id, project_id, kind, status, note, actor, created_at').in('project_id', ids).eq('internal', false).order('created_at', { ascending: false }).limit(200),
          db.from('contact_import_jobs').select('id, project_id, source, status, created_count, updated_count, notes_count, created_at').in('project_id', ids).eq('user_id', user.userId).order('created_at', { ascending: false }).limit(100),
        ])
        : [{ data: [] }, { data: [] }]
      return res.status(200).json({
        allowed: gate.allowed, enabled: settings.enabled, quote, annual, free_for_annual: settings.free_for_annual, prices: settings.prices,
        limit: { max: gate.max, open: gate.open },
        projects: (projects || []).map(p => ({
          ...customerView(p),
          events: (events || []).filter(e => e.project_id === p.id),
          imports: (imports || []).filter(i => i.project_id === p.id),
        })),
      })
    }

    if (req.method === 'POST') {
      if (!gate.allowed) return res.status(403).json(planError('allow_migration_service'))
      if (!settings.enabled) return res.status(403).json({ error: 'The migration service is paused', code: 'service_paused' })
      if (gate.max >= 0 && gate.open >= gate.max) return res.status(403).json({ error: 'You already have the open migration projects your plan allows', code: 'limit_reached', max: gate.max })
      const v = validateRequest(req.body || {})
      if (!v.ok) return res.status(400).json({ error: 'Check the highlighted fields', code: 'invalid_fields', fields: v.fields })
      const lang = ['en', 'ar', 'fr', 'tr'].includes(String(req.body?.language)) ? String(req.body.language) : null
      const { data, error } = await db.from('migration_projects').insert({
        ...v.value, user_id: user.userId, origin: 'app', language: lang,
        ...(() => { const q = quoteFor(settings, annual, v.value.data_size); return { billing: q.billing, price: q.price, currency: q.currency } })(),
        checklist: defaultChecklist(), created_by: user.actualUserId || null,
      }).select('*').single()
      if (error) throw error
      await addEvent(db, { project_id: data.id, user_id: user.userId, kind: 'status', status: 'requested', actor: 'customer', actor_id: user.actualUserId || user.userId })
      await logAction({ userId: user.actualUserId || user.userId, action: 'migration_requested', resource: 'migration', details: { id: data.id, source: v.value.source_crm } })
      await notifyAdminsMigrationRequest({ ...v.value, id: data.id, origin: 'app', billing: data.billing, price: Number(data.price) || 0, currency: data.currency })
      return res.status(201).json({ project: { ...customerView(data), events: [], imports: [] } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'projects')
  }
}
