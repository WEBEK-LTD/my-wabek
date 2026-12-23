import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { memberCan } from '@/lib/auth'
import { FIELD_KEY_RE, isLifecycleStage, isUuidLike, normalizeFieldValue } from '@/lib/crm/core'
import { contactDeals } from '@/lib/crm/contact-deals'
import { loadScoreRules, rescoreContact } from '@/lib/crm/score'
import { accountPeople, crmDbError, isAccountPerson, ownContact, requireCrm, setLifecycle, str } from '@/lib/crm/server'
import { applyAccess, messageFilter, recordAccess, recordVisible } from '@/lib/governance/scope'
import { auditChange } from '@/lib/governance/audit'

/**
 * GET   /api/crm/contacts/:id → 360° profile header data:
 *   { contact, fields, people, plan, stats, open_tasks, deals, lifecycle_history, score }
 *   The lead score is recalculated when older than an hour (Pro).
 * PATCH /api/crm/contacts/:id
 *   { lifecycle_stage?, owner_id?: uuid|null, fields?: { key: value|null }, name?, email?, tags? }
 */
const patchSchema = z.object({
  lifecycle_stage: z.string().optional(),
  owner_id: z.string().uuid().nullable().optional(),
  fields: z.record(z.union([z.string().max(1000), z.number(), z.null()])).optional(),
  name: z.string().max(200).nullable().optional(),
  email: z.string().email().max(254).nullable().optional().or(z.literal('')),
  tags: z.array(z.string().max(100)).max(100).optional(),
})

const HOUR = 3600_000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = str(req.query.id)
  if (!isUuidLike(id)) return res.status(404).json({ error: 'Contact not found' })
  const access = await recordAccess(ctx.user)
  if (!(await recordVisible(access, 'contact', id))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })

  let contact: Record<string, any> | null // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    contact = await ownContact(db, ownerId, id)
  } catch (e) {
    return crmDbError(res, e, 'contact load')
  }
  if (!contact) return res.status(404).json({ error: 'Contact not found' })

  if (req.method === 'GET') {
    try {
      const threads = await messageFilter(access, id) || (<Q>(q: Q) => q)
      const own = () => threads(db.from('messages').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('contact_id', id))
      const [fields, people, total, outbound, latest, tasks, history, deals, pinned] = await Promise.all([
        db.from('crm_field_definitions').select('*').eq('user_id', ownerId).order('position').order('created_at'),
        accountPeople(db, ownerId),
        own(),
        own().eq('direction', 'outbound'),
        threads(db.from('messages').select('created_at').eq('user_id', ownerId).eq('contact_id', id)).order('created_at', { ascending: false }).limit(1),
        applyAccess(db.from('crm_tasks').select('*').eq('user_id', ownerId).eq('contact_id', id).eq('status', 'open'), access, 'task').order('due_at', { ascending: true, nullsFirst: false }).limit(20),
        db.from('crm_lifecycle_history').select('*').eq('user_id', ownerId).eq('contact_id', id).order('created_at', { ascending: false }).limit(20),
        contactDeals(db, ownerId, id, access).catch(() => []),
        db.from('crm_notes').select('*').eq('user_id', ownerId).eq('contact_id', id).eq('pinned', true).order('created_at', { ascending: false }).limit(50),
      ])
      for (const r of [fields, tasks, history, pinned]) if (r.error) return crmDbError(res, r.error, 'profile')

      let score = { score: contact.lead_score ?? 0, breakdown: contact.lead_score_breakdown || [], updated_at: contact.lead_score_updated_at || null, rules: null as unknown }
      if (ctx.plan.allow_lead_scoring) {
        const rules = await loadScoreRules(db, ownerId)
        const stale = !contact.lead_score_updated_at || Date.now() - new Date(contact.lead_score_updated_at).getTime() > HOUR
        if (stale) {
          try {
            const r = await rescoreContact(db, ownerId, contact as never, rules)
            score = { score: r.score, breakdown: r.breakdown, updated_at: new Date().toISOString(), rules }
            contact.lead_score = r.score
          } catch (e) {
            console.error('[crm] rescore failed:', (e as Error).message)
            score.rules = rules
          }
        } else score.rules = rules
      }

      const totalCount = total.count ?? 0
      const outboundCount = outbound.count ?? 0
      return res.status(200).json({
        contact,
        fields: fields.data || [],
        people,
        me: ctx.actorId,
        plan: ctx.plan,
        can: { inbox: memberCan(ctx.user, 'inbox', 'GET'), campaigns: memberCan(ctx.user, 'campaigns', 'GET'), edit: memberCan(ctx.user, 'crm', 'POST') },
        stats: { total: totalCount, outbound: outboundCount, inbound: Math.max(0, totalCount - outboundCount), last_activity: latest.data?.[0]?.created_at || null },
        open_tasks: tasks.data || [],
        deals,
        lifecycle_history: history.data || [],
        pinned_notes: pinned.data || [],
        score,
      })
    } catch (e) {
      return crmDbError(res, e, 'profile')
    }
  }

  // PATCH
  if (!memberCan(ctx.user, 'crm', 'PATCH')) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
  const parsed = patchSchema.safeParse(req.body || {})
  if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
  const b = parsed.data
  const patch: Record<string, unknown> = {}
  try {
    if (b.owner_id !== undefined) {
      if (b.owner_id && b.owner_id !== contact.owner_id && !(await isAccountPerson(db, ownerId, b.owner_id))) return res.status(400).json({ error: 'Invalid owner', code: 'invalid_owner' })
      patch.owner_id = b.owner_id
    }
    if (b.name !== undefined) patch.name = b.name ? b.name.trim() || null : null
    if (b.email !== undefined) patch.email = b.email || null
    if (b.tags !== undefined) patch.tags = Array.from(new Set(b.tags.map(t => t.trim()).filter(Boolean)))
    if (b.fields) {
      const { data: defs, error } = await db.from('crm_field_definitions').select('key, type, options').eq('user_id', ownerId)
      if (error) return crmDbError(res, error, 'field defs')
      const byKey = new Map((defs || []).map(d => [d.key as string, d]))
      const vars: Record<string, unknown> = { ...(contact.variables && typeof contact.variables === 'object' ? contact.variables : {}) }
      const errors: Record<string, string> = {}
      for (const [key, raw] of Object.entries(b.fields)) {
        if (!FIELD_KEY_RE.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) { errors[key] = 'invalid_key'; continue }
        const def = byKey.get(key)
        const v = def
          ? normalizeFieldValue({ type: def.type, options: Array.isArray(def.options) ? def.options : [] }, raw)
          : normalizeFieldValue({ type: 'text', options: [] }, raw)
        if (!v.ok) { errors[key] = v.error; continue }
        if (v.value === null) delete vars[key]
        else {
          if (!(key in vars) && Object.keys(vars).length >= 100) { errors[key] = 'too_many_fields'; continue }
          vars[key] = v.value
        }
      }
      if (Object.keys(errors).length) return res.status(400).json({ error: 'Invalid field values', code: 'invalid_fields', fields: errors })
      patch.variables = vars
    }
    if (Object.keys(patch).length) {
      const { error } = await db.from('contacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId)
      if (error) return crmDbError(res, error, 'contact update')
    }
    if (b.lifecycle_stage !== undefined) {
      if (!isLifecycleStage(b.lifecycle_stage)) return res.status(400).json({ error: 'Invalid stage', code: 'invalid_stage' })
      await setLifecycle(db, ownerId, [id], b.lifecycle_stage, ctx.actorId, 'manual')
    }
    const updated = await ownContact(db, ownerId, id)
    await auditChange(req, ctx.user, 'contact', id, contact, updated)
    return res.status(200).json({ contact: updated })
  } catch (e) {
    return crmDbError(res, e, 'contact patch')
  }
}
