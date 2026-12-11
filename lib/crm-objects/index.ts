// Public server API of custom objects (#97) for other CRM modules — e.g.
// industry templates (crm/onboarding) that create a "Property" or "Course"
// object for an account. Idempotent by object key; plan limits apply unless
// `ignorePlan` is passed by a trusted server-side caller.
//
//   import { defineObjectType, createObjectRecord, listObjectTypes } from '@/lib/crm-objects'
//   await defineObjectType(ownerId, {
//     key: 'property', label: 'Property', label_plural: 'Properties', icon: 'home',
//     fields: [{ key: 'address', label: 'Address', type: 'text', required: true }, { key: 'price', label: 'Price', type: 'currency', currency: 'SAR' }],
//     relations: { contact: true, company: false, deal: true },
//   }, { source: 'template:real_estate' })
import { supabaseAdmin } from '@/lib/supabase'
import { getIbPlan, type IbPlan } from '@/lib/insights/plan'
import { sanitizeObjectType, type ObjectField, type ObjectIcon, type ObjectRelations } from './core'
import { createRecord, createType, getType, listTypes, updateType, ObjectErr, type ObjectTypeRow } from './server'

export type { ObjectField, ObjectIcon, ObjectRelations, ObjectTypeRow }
export { ObjectErr }
export { OBJECT_ICONS } from './core'

export interface ObjectTypeSpec {
  key: string
  label: string
  label_plural?: string
  icon?: ObjectIcon
  description?: string
  fields: Array<Partial<ObjectField> & { key: string; label: string; type: ObjectField['type'] }>
  primary_field?: string
  relations?: Partial<ObjectRelations>
}

const UNLIMITED: IbPlan = {
  features: { allow_churn_forecast: true, allow_rfm: true, allow_photo_reco: true, allow_companies: true, allow_branches: true, allow_custom_objects: true },
  limits: { max_photo_reco_month: -1, max_companies: -1, max_branches: -1, max_custom_objects: -1 },
}

/**
 * Create the object type, or — when the key exists — add the spec's missing
 * fields to it (existing fields and labels are left as the account edited
 * them). Returns the type and whether it was created.
 * Throws ObjectErr('plan_limit' | 'invalid_*') or database errors.
 */
export async function defineObjectType(ownerId: string, spec: ObjectTypeSpec, opts: { source?: string; ignorePlan?: boolean } = {}): Promise<{ type: ObjectTypeRow; created: boolean }> {
  const db = supabaseAdmin()
  const v = sanitizeObjectType(spec)
  if (!v.ok) throw new ObjectErr(v.error, v.field ? { field: v.field } : {})
  const existing = await getType(db, ownerId, v.values.key!)
  if (existing) {
    const have = new Set(existing.fields.map(f => f.key))
    const missing = (v.values.fields || []).filter(f => !have.has(f.key))
    if (!missing.length) return { type: existing, created: false }
    return { type: await updateType(db, ownerId, existing.key, { fields: [...existing.fields, ...missing], primary_field: existing.primary_field }), created: false }
  }
  const plan = opts.ignorePlan ? UNLIMITED : await getIbPlan(ownerId)
  if (!opts.ignorePlan && !plan.features.allow_custom_objects) throw new ObjectErr('plan_limit', { limit: 0 })
  return { type: await createType(db, ownerId, null, plan, spec, opts.source || 'api'), created: true }
}

/** Add a record to an object type of the account (values keyed by field key). */
export async function createObjectRecord(ownerId: string, typeKey: string, input: { values: Record<string, unknown>; contact_id?: string | null; company_id?: string | null; deal_id?: string | null; external_id?: string | null }) {
  const db = supabaseAdmin()
  const type = await getType(db, ownerId, typeKey)
  if (!type) throw new ObjectErr('not_found')
  return createRecord(db, ownerId, null, type, input as Record<string, unknown>)
}

export async function listObjectTypes(ownerId: string) {
  return listTypes(supabaseAdmin(), ownerId)
}
