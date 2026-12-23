import type { NextApiRequest, NextApiResponse } from 'next'
import { chunks, isUuid, runLimited, scanContacts } from '@/lib/contacts-query'
import { isLifecycleStage, normalizeFieldValue, parseCrmFilter, type LifecycleStage } from '@/lib/crm/core'
import { applyCrmExtras, applyCrmFilter, baseFilter } from '@/lib/crm/query'
import { crmDbError, isAccountPerson, requireCrm, setLifecycle } from '@/lib/crm/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'

/**
 * POST /api/crm/customers/bulk — bulk edit from the CRM list.
 *   { action: 'set_lifecycle', stage }
 *   { action: 'set_owner', owner_id: uuid | null }
 *   { action: 'set_field', key, value }            (value '' / null clears it)
 *   { action: 'add_tag' | 'remove_tag', tags: string[] }
 * Target: { ids: uuid[] } (≤ 1000) or { filter: {…CRM filter} } (≤ 50,000);
 * only customers the person may see (record access, branches).
 * → { success, action, matched, affected }
 */
const MAX_IDS = 1000
const MAX_FILTER = 50_000

type Row = { id: string; created_at: string; tags: string[] | null; variables: Record<string, unknown> | null }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res, { write: true })
  if (!ctx) return
  const { db, ownerId } = ctx
  const body = (req.body || {}) as Record<string, unknown>
  const action = String(body.action || '')
  if (!['set_lifecycle', 'set_owner', 'set_field', 'add_tag', 'remove_tag'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action', code: 'invalid_action' })
  }

  // Action payload
  let stage: LifecycleStage | null = null
  let ownerTo: string | null = null
  let fieldKey = ''
  let fieldValue: string | null = null
  let tags: string[] = []
  if (action === 'set_lifecycle') {
    if (!isLifecycleStage(body.stage)) return res.status(400).json({ error: 'Invalid stage', code: 'invalid_stage' })
    stage = body.stage
  } else if (action === 'set_owner') {
    if (body.owner_id !== null && !isUuid(body.owner_id)) return res.status(400).json({ error: 'Invalid owner', code: 'invalid_owner' })
    ownerTo = (body.owner_id as string | null) || null
    if (ownerTo && !(await isAccountPerson(db, ownerId, ownerTo))) return res.status(400).json({ error: 'Invalid owner', code: 'invalid_owner' })
  } else if (action === 'set_field') {
    fieldKey = String(body.key || '')
    const { data: def, error } = await db.from('crm_field_definitions').select('*').eq('user_id', ownerId).eq('key', fieldKey).maybeSingle()
    if (error) return crmDbError(res, error, 'bulk field def')
    if (!def) return res.status(400).json({ error: 'Unknown field', code: 'unknown_field' })
    const v = normalizeFieldValue({ type: def.type, options: Array.isArray(def.options) ? def.options : [] }, body.value)
    if (!v.ok) return res.status(400).json({ error: 'Invalid value', code: v.error })
    fieldValue = v.value
  } else {
    const list = Array.isArray(body.tags) ? body.tags : []
    tags = Array.from(new Set(list.filter((t): t is string => typeof t === 'string').map(t => t.trim().slice(0, 100)).filter(Boolean)))
    if (!tags.length || tags.length > 20) return res.status(400).json({ error: 'tags required', code: 'invalid_tags' })
  }

  // Target
  let ids: string[] | null = null
  const filter = body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter)
    ? parseCrmFilter({ ...body.filter, ...((body.filter as Record<string, unknown>).owner === 'me' ? { owner: ctx.actorId } : {}) }) : null
  if (!filter) {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.some(i => !isUuid(i))) return res.status(400).json({ error: 'ids array required' })
    ids = Array.from(new Set(body.ids as string[]))
    if (ids.length > MAX_IDS) return res.status(400).json({ error: `Too many ids (max ${MAX_IDS})` })
  }

  try {
    // Resolve the target rows (id, tags, variables).
    const access = await recordAccess(ctx.user)
    const rows: Row[] = []
    if (filter) {
      const { count, error } = await applyAccess(applyCrmFilter(db.from('contacts').select('id', { count: 'exact', head: true }), ownerId, filter), access, 'contact')
      if (error) return crmDbError(res, error, 'bulk count')
      if ((count || 0) > MAX_FILTER) return res.status(400).json({ error: `Too many contacts for one bulk action (max ${MAX_FILTER}). Narrow the filter.`, code: 'bulk_too_many', limit: MAX_FILTER })
      await scanContacts<Row>(db, ownerId, baseFilter(filter), {
        select: 'id, created_at, tags, variables', max: MAX_FILTER, where: q => applyAccess(applyCrmExtras(q, filter), access, 'contact'), onRows: r => { rows.push(...r) },
      })
    } else {
      await runLimited(chunks(ids!, 200), 6, async part => {
        const { data, error } = await applyAccess(db.from('contacts').select('id, created_at, tags, variables').eq('user_id', ownerId).in('id', part), access, 'contact')
        if (error) throw error
        rows.push(...((data || []) as Row[]))
      })
    }
    const matched = rows.length
    const now = new Date().toISOString()
    let affected = 0

    if (stage) {
      affected = await setLifecycle(db, ownerId, rows.map(r => r.id), stage, ctx.actorId, 'bulk')
    } else if (action === 'set_owner') {
      await runLimited(chunks(rows.map(r => r.id), 200), 6, async part => {
        const { count, error } = await db.from('contacts').update({ owner_id: ownerTo, updated_at: now }, { count: 'exact' }).eq('user_id', ownerId).in('id', part)
        if (error) throw error
        affected += count || 0
      })
    } else {
      // Per-row arrays/objects: group rows that end up identical.
      const groups = new Map<string, { patch: Record<string, unknown>; ids: string[] }>()
      for (const r of rows) {
        let patch: Record<string, unknown> | null = null
        if (action === 'set_field') {
          const vars = { ...(r.variables && typeof r.variables === 'object' ? r.variables : {}) }
          if (fieldValue === null) { if (!(fieldKey in vars)) continue; delete vars[fieldKey] } else {
            if (vars[fieldKey] === fieldValue) continue
            if (!(fieldKey in vars) && Object.keys(vars).length >= 100) continue
            vars[fieldKey] = fieldValue
          }
          patch = { variables: vars }
        } else {
          const cur = Array.isArray(r.tags) ? r.tags : []
          const next = action === 'add_tag' ? Array.from(new Set([...cur, ...tags])).slice(0, 100) : cur.filter(t => !tags.includes(t))
          if (next.length === cur.length && next.every((t, i) => t === cur[i])) continue
          patch = { tags: next }
        }
        const key = JSON.stringify(patch)
        const g = groups.get(key) || groups.set(key, { patch, ids: [] }).get(key)!
        g.ids.push(r.id)
      }
      const writes: Array<{ patch: Record<string, unknown>; ids: string[] }> = []
      for (const g of Array.from(groups.values())) for (const part of chunks(g.ids, 200)) writes.push({ patch: g.patch, ids: part })
      await runLimited(writes, 6, async w => {
        const { count, error } = await db.from('contacts').update({ ...w.patch, updated_at: now }, { count: 'exact' }).eq('user_id', ownerId).in('id', w.ids)
        if (error) throw error
        affected += count || 0
      })
    }
    if (affected) {
      await audit(req, ctx.user, {
        action: 'update', entity_type: 'contact', summary: `bulk ${action}: ${affected} contacts`,
        after: stage ? { lifecycle_stage: stage } : action === 'set_owner' ? { owner_id: ownerTo } : action === 'set_field' ? { [fieldKey]: fieldValue } : { tags },
      })
    }
    return res.status(200).json({ success: true, action, matched, affected })
  } catch (e) {
    return crmDbError(res, e, `bulk ${action}`)
  }
}
