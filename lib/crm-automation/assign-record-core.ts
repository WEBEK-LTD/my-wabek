// Assign one contact or deal to one member (crm/gaps #8) — PURE decision.
//
// A record that already has an owner keeps it unless the caller asks to
// overwrite (manual choices win, as in lead assignment). The target must be
// the account owner or an active member who may see the record's section.

export type AssignKind = 'contact' | 'deal'
export type AssignDecision = 'assign' | 'already' | 'kept'

export function assignDecision(current: string | null | undefined, memberId: string, overwrite: boolean): AssignDecision {
  if (current === memberId) return 'already'
  if (current && !overwrite) return 'kept'
  return 'assign'
}

/** Owner column per record type (the same columns record scopes read). */
export const OWNER_COLUMN: Record<AssignKind, { table: 'contacts' | 'crm_deals'; column: 'owner_id' | 'owner_member_id' }> = {
  contact: { table: 'contacts', column: 'owner_id' },
  deal: { table: 'crm_deals', column: 'owner_member_id' },
}

/** Team section a member needs (view) to own the record. */
export const SECTION_OF: Record<AssignKind, 'contacts' | 'crm'> = { contact: 'contacts', deal: 'crm' }

export function memberMayOwn(p: { ownerId: string; memberId: string; allowed: Set<string> | null }): boolean {
  if (p.memberId === p.ownerId) return true
  return !!p.allowed?.has(p.memberId)
}
