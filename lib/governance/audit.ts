// Audit trail (#100) and recycle bin (#102) hooks the other areas call.
//
//   const before = await snapshotRecord(ownerId, 'deal', id)        // before an update / delete
//   await auditChange(req, user, 'deal', id, before, after)          // after an update
//   await governDelete(req, user, 'deal', id)                        // right before a delete
//   await governDeleteContacts(req, user, ids)                       // deletes many contacts
//   await audit(req, user, { action: 'export', entity_type: 'export', summary: 'contacts.csv' })
//
// Everything here is best effort and never throws (but governDeleteContacts):
// an audit or recycle-bin failure must not break the change itself. Events are
// only stored while the account's plan includes the audit log; snapshots only
// while it includes backups (recycle bin). Server-side only.
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from '../supabase'
import { getUserPlan, getUserPlanOrThrow } from '../middleware'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import type { JWTPayload } from '../auth'
import { chunks, runLimited } from '../contacts-query'
import { govPlanFrom, govSettings, loadGov, type GovPlan } from './settings'
import { auditDiff, redact, type AuditEntityType } from './audit-logic'
import { requestIp } from './guard'
import { selectAll } from '../reports/server'

type Actor = Pick<JWTPayload, 'userId' | 'actualUserId' | 'email'> & { ws?: string; impersonatedBy?: string }

const PLAN_TTL_MS = 60_000
const planCache = new Map<string, { v: GovPlan; exp: number }>()
let auditMissingUntil = 0
let binMissingUntil = 0

/** Plan flags of an account (cached a minute). Failures → everything off, asked again next time. */
export async function govPlanOf(ownerId: string): Promise<GovPlan> {
  const now = Date.now()
  const hit = planCache.get(ownerId)
  if (hit && hit.exp > now) return hit.v
  const plan = await getUserPlan(ownerId)
  const v = govPlanFrom(plan)
  if (plan) planCache.set(ownerId, { v, exp: now + PLAN_TTL_MS })
  if (planCache.size > 5000) planCache.forEach((x, k) => { if (x.exp <= now) planCache.delete(k) })
  return v
}

function viaOf(req: NextApiRequest | null | undefined, actor: Actor | null): 'dashboard' | 'api' | 'mobile' | 'system' | 'agency' {
  if (!actor) return 'system'
  if (actor.ws) return 'agency'
  const url = String(req?.url || '')
  if (url.startsWith('/api/v1/') || url.startsWith('/api/gateway')) return 'api'
  const ua = String(req?.headers?.['user-agent'] || '')
  if (/okhttp|Expo|CFNetwork|WABEK-App/i.test(ua)) return 'mobile'
  return 'dashboard'
}

export interface AuditInput {
  action: string
  entity_type: AuditEntityType | string
  entity_id?: string | null
  summary?: string | null
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

/** Stores one audit event for the actor's account. */
export async function audit(req: NextApiRequest | null | undefined, actor: Actor | null, ownerIdOrInput: string | AuditInput, maybeInput?: AuditInput): Promise<void> {
  const ownerId = typeof ownerIdOrInput === 'string' ? ownerIdOrInput : actor?.userId
  const input = (typeof ownerIdOrInput === 'string' ? maybeInput : ownerIdOrInput) as AuditInput
  if (!ownerId || !input) return
  const now = Date.now()
  if (auditMissingUntil > now) return
  try {
    if (!(await govPlanOf(ownerId)).allow_audit_log) return
    const actorId = actor ? actor.actualUserId || actor.userId : null
    // During a support session (admin "Log in as user") the change is the
    // admin's: tagged impersonated_by (migration 385).
    const impBy = actor?.impersonatedBy || null
    const row: Record<string, unknown> = {
      user_id: ownerId,
      actor_id: impBy || actorId,
      actor_label: impBy ? 'WABEK support' : actor?.email ? String(actor.email).slice(0, 200) : null,
      via: viaOf(req, actor),
      action: String(input.action).slice(0, 60),
      entity_type: String(input.entity_type).slice(0, 40),
      entity_id: input.entity_id ? String(input.entity_id).slice(0, 100) : null,
      summary: input.summary ? String(input.summary).slice(0, 300) : null,
      before: input.before ? redact(input.before) : null,
      after: input.after ? redact(input.after) : null,
      ip_address: req ? requestIp(req).slice(0, 64) || null : null,
      user_agent: req ? String(req.headers['user-agent'] || '').slice(0, 300) || null : null,
      ...(impBy ? { impersonated_by: impBy } : {}),
    }
    let { error } = await supabaseAdmin().from('audit_events').insert(row)
    if (error && impBy && /impersonated_by/.test(error.message || '')) {
      // Migration 385 not applied yet: keep the event, mark it in the label.
      const { impersonated_by: _i, ...rest } = row
      ;({ error } = await supabaseAdmin().from('audit_events').insert(rest))
    }
    if (error) {
      if (isMissingDbObject(error)) { warnMissingOnce('audit_events (240)', error); auditMissingUntil = now + 5 * 60_000 }
      else console.error('[audit] insert failed:', error.message)
    }
  } catch (e) {
    console.error('[audit] error:', e)
  }
}

/** Audit an update: only the changed fields are stored. Nothing changed → nothing stored. */
export async function auditChange(
  req: NextApiRequest | null | undefined, actor: Actor | null, entity: AuditEntityType, id: string,
  before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined,
  opts: { ownerId?: string; summary?: string; action?: string } = {},
): Promise<void> {
  try {
    const d = auditDiff(before, after)
    if (!d.before && !d.after) return
    await audit(req, actor, opts.ownerId || actor?.userId || '', {
      action: opts.action || (before ? 'update' : 'create'), entity_type: entity, entity_id: id,
      summary: opts.summary || (d.changed.length ? d.changed.slice(0, 8).join(', ') : null),
      before: d.before, after: d.after,
    })
  } catch { /* best effort */ }
}

// ── Recycle bin ──────────────────────────────────────────────────────────────
export type BinEntity = 'deal' | 'contact' | 'task' | 'ticket'

// children = rows the database deletes with the record; `order` makes paging stable.
// Migrations 448 (restore) and 449 (pipelines) use the same children.
export const BIN_TABLES: Record<BinEntity, { table: string; label: string[]; children: { table: string; column: string; order: string }[] }> = {
  deal: { table: 'crm_deals', label: ['title'], children: [{ table: 'crm_deal_activities', column: 'deal_id', order: 'id' }, { table: 'crm_notes', column: 'deal_id', order: 'id' }] },
  // The journeys that already know the contact: without these rows they would take it for a new one.
  contact: { table: 'contacts', label: ['name', 'phone'], children: [{ table: 'journey_seen', column: 'contact_id', order: 'journey_id' }] },
  task: { table: 'crm_tasks', label: ['title'], children: [] },
  ticket: { table: 'helpdesk_tickets', label: ['subject'], children: [{ table: 'helpdesk_ticket_events', column: 'ticket_id', order: 'id' }] },
}

/** Days a deleted record can be restored; null = the plan has no recycle bin. Throws when the plan cannot be read. */
export async function recycleBinDays(ownerId: string): Promise<number | null> {
  if (!govPlanFrom(await getUserPlanOrThrow(ownerId)).allow_backups) return null
  return (await govSettings(ownerId)).recycle_bin_days
}

/** The raw row of a record of the account (null when missing / on errors). */
export async function snapshotRecord(ownerId: string, entity: BinEntity, id: string): Promise<Record<string, unknown> | null> {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null
  try {
    const { data } = await supabaseAdmin().from(BIN_TABLES[entity].table).select('*').eq('user_id', ownerId).eq('id', id).maybeSingle()
    return (data as Record<string, unknown> | null) || null
  } catch {
    return null
  }
}

/**
 * Call right before deleting a record: keeps a restorable copy in the recycle
 * bin (plan with backups) and records the deletion in the audit trail.
 */
export async function governDelete(req: NextApiRequest | null | undefined, actor: Actor, entity: BinEntity, id: string, row?: Record<string, unknown> | null): Promise<void> {
  const ownerId = actor.userId
  try {
    const data = row || await snapshotRecord(ownerId, entity, id)
    if (!data) return
    const cfg = BIN_TABLES[entity]
    const label = cfg.label.map(k => data[k]).filter(v => typeof v === 'string' && v).join(' · ').slice(0, 200) || null
    const plan = await govPlanOf(ownerId)
    if (plan.allow_backups && binMissingUntil <= Date.now()) {
      const db = supabaseAdmin()
      const children: Record<string, unknown[]> = {}
      for (const c of cfg.children) {
        try { children[c.table] = await selectAll(db.from(c.table).select('*').eq(c.column, id).order(c.order)) } catch (e) { console.error(`[recycle-bin] copy of ${c.table} failed:`, (e as { message?: string })?.message) }
      }
      const days = (await govSettings(ownerId)).recycle_bin_days || 30
      const { error } = await db.from('recycle_bin').insert({
        user_id: ownerId, entity_type: entity, entity_id: id, label, data,
        children: Object.keys(children).length ? children : null,
        deleted_by: actor.actualUserId || actor.userId,
        expires_at: new Date(Date.now() + days * 86400_000).toISOString(),
      })
      if (error) {
        if (isMissingDbObject(error)) { warnMissingOnce('recycle_bin (240)', error); binMissingUntil = Date.now() + 5 * 60_000 }
        else console.error('[recycle-bin] snapshot failed:', error.message)
      }
    }
    await audit(req, actor, ownerId, { action: 'delete', entity_type: entity, entity_id: id, summary: label, before: data })
  } catch (e) {
    console.error('[recycle-bin] error:', e)
  }
}

/**
 * Deletes many contacts of the account. With backups in the plan each part is
 * copied to the recycle bin and deleted in one transaction (migration 409), so
 * nothing is deleted without its copy; one audit entry holds the count.
 * Stops at `deadline`: returns how many were deleted. Throws on DB errors.
 */
export async function governDeleteContacts(req: NextApiRequest | null | undefined, actor: Actor, ids: string[], deadline = Infinity): Promise<number> {
  const ownerId = actor.userId
  const [plan, gov] = await Promise.all([getUserPlanOrThrow(ownerId), loadGov(ownerId)])
  if (!gov.ok) throw new Error('recycle bin settings could not be read')
  const keepUntil = govPlanFrom(plan).allow_backups
    ? new Date(Date.now() + (gov.effective.recycle_bin_days || 30) * 86400_000).toISOString() : null
  let deleted = 0
  try {
    await runLimited(chunks(ids, 500), 4, async part => {
      if (Date.now() > deadline) return
      const { data, error } = await supabaseAdmin().rpc('contacts_bulk_delete', {
        p_user: ownerId, p_ids: part, p_by: actor.actualUserId || ownerId, p_keep_until: keepUntil,
      })
      if (error) throw new Error(error.message)
      deleted += Number(data) || 0
    })
  } finally {
    if (deleted) await audit(req, actor, ownerId, { action: 'delete', entity_type: 'contact', summary: `bulk delete: ${deleted} contacts` })
  }
  return deleted
}
