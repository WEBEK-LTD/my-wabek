// Assign a given contact or deal to a given member (crm/gaps #8). Server-only.
// Used by the field-team adapter assignLeadToRep (business-card leads) and
// available to other areas. Permissions: the member must be the account owner
// or an active member whose team permissions let them see the section
// (contacts / crm). Plan: allow_lead_assignment (the lead-assignment feature).
// Logged in crm_assignment_log; the member gets the "lead assigned" bell + push.
import { isUuidLike as isUuid } from '@/lib/crm/core'
import { teamAudience } from '@/lib/team-recipients'
import { contactLabel } from '@/lib/channels/phone-display'
import { isMissingDbObject } from '@/lib/db-compat'
import { automationPlanFor, type DB } from './server'
import { clip, notifyPerson } from './notify'
import { OWNER_COLUMN, SECTION_OF, assignDecision, memberMayOwn, type AssignKind } from './assign-record-core'

export type AssignRecordResult =
  | { ok: true; changed: boolean; decision: 'assign' | 'already' | 'kept'; from: string | null }
  | { ok: false; code: 'invalid' | 'not_found' | 'member_not_allowed' | 'plan_feature' }

export async function assignRecordToMember(db: DB, p: {
  ownerId: string; kind: AssignKind; id: string; memberId: string
  /** Replace an existing owner (default false: a set owner is kept). */
  overwrite?: boolean
  /** Bell + push to the member (default true). */
  notify?: boolean
  /** Short text shown with the notification, e.g. "Business card". */
  reason?: string
  /** Skip the plan check (caller already checked a plan flag of its own). */
  skipPlanCheck?: boolean
}): Promise<AssignRecordResult> {
  if (!isUuid(p.id) || !isUuid(p.memberId) || !isUuid(p.ownerId)) return { ok: false, code: 'invalid' }
  if (!p.skipPlanCheck) {
    const plan = await automationPlanFor(p.ownerId).catch(() => null)
    if (!plan?.allow_lead_assignment) return { ok: false, code: 'plan_feature' }
  }
  const audience = p.memberId === p.ownerId ? null : await teamAudience(p.ownerId, SECTION_OF[p.kind], null, [p.memberId])
  if (!memberMayOwn({ ownerId: p.ownerId, memberId: p.memberId, allowed: audience ? audience.allowed : null })) return { ok: false, code: 'member_not_allowed' }

  const { table, column } = OWNER_COLUMN[p.kind]
  const label = p.kind === 'contact' ? 'name, phone' : 'title'
  const { data: row, error } = await db.from(table).select(`id, ${column}, ${label}`).eq('user_id', p.ownerId).eq('id', p.id).maybeSingle()
  if (error) throw error
  if (!row) return { ok: false, code: 'not_found' }
  const r = row as unknown as Record<string, unknown>
  const current = (r[column] as string | null) || null
  const decision = assignDecision(current, p.memberId, !!p.overwrite)
  if (decision !== 'assign') return { ok: true, changed: false, decision, from: current }

  // Compare-and-set: a concurrent manual choice is not overwritten.
  let q = db.from(table).update({ [column]: p.memberId, updated_at: new Date().toISOString() }).eq('user_id', p.ownerId).eq('id', p.id)
  q = current ? q.eq(column, current) : q.is(column, null)
  const { data: upd, error: uErr } = await q.select('id').maybeSingle()
  if (uErr) throw uErr
  if (!upd) return { ok: true, changed: false, decision: 'kept', from: current }

  const { error: logErr } = await db.from('crm_assignment_log').insert({
    user_id: p.ownerId, member_id: p.memberId, from_member_id: current, reason: 'automation',
    ...(p.kind === 'contact' ? { contact_id: p.id } : { deal_id: p.id }),
  })
  if (logErr && !isMissingDbObject(logErr)) console.error('[crm-automation] assign log failed:', logErr.message)

  if (p.notify !== false && p.memberId !== p.ownerId) {
    const name = p.kind === 'contact' ? contactLabel(r as { name?: string | null; phone?: string | null }) : String(r.title || '')
    await notifyPerson({
      ownerId: p.ownerId, to: p.memberId, channels: ['in_app', 'push'], code: 'crm_lead_assigned',
      params: { contact: clip(name, 80), reason: p.reason ? ` · ${clip(p.reason, 80)}` : '' },
      title: p.kind === 'contact' ? 'New lead assigned to you' : 'New deal assigned to you', body: name,
      link: p.kind === 'contact' ? `/dashboard/crm/contacts/${p.id}` : `/dashboard/crm/deals?deal=${p.id}`,
      push: { kind: 'lead_assigned', vars: { contact: clip(name, 80) }, extra: p.kind === 'contact' ? { contact_id: p.id } : {} },
    })
  }
  return { ok: true, changed: true, decision, from: current }
}
