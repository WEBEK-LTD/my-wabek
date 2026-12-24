// Custom fields of a contact import: the fields the account has, and names for
// new columns whose key ("field_1") does not say what they hold. Server-only.
import type { supabaseAdmin } from '../supabase'
import type { KnownField } from '../integrations/import'
import { sanitizeFieldDefinition } from './core'
import { underLimit } from './contacts-plan'
import { crmPlanFor } from './server'

type Db = ReturnType<typeof supabaseAdmin>

/** Defined fields first, then the keys the newest contacts use without a definition. */
export async function knownFields(db: Db, ownerId: string): Promise<KnownField[]> {
  const [defs, sample] = await Promise.all([
    db.from('crm_field_definitions').select('key, label').eq('user_id', ownerId).order('position').order('created_at'),
    db.from('contacts').select('variables').eq('user_id', ownerId).not('variables', 'eq', '{}').order('created_at', { ascending: false }).limit(500),
  ])
  const out = new Map<string, string>()
  for (const d of defs.data || []) out.set(d.key as string, d.label as string)
  const used = new Set<string>()
  for (const r of sample.data || []) if (r.variables && typeof r.variables === 'object' && !Array.isArray(r.variables)) for (const k of Object.keys(r.variables)) if (!out.has(k)) used.add(k)
  for (const k of Array.from(used).sort().slice(0, 100)) out.set(k, k)
  return Array.from(out, ([key, label]) => ({ key, label }))
}

/**
 * Keeps the header of a column as the name of its field ({ field_1: 'تاريخ الميلاد' }),
 * as far as the plan has room for defined fields. The values are saved either way.
 */
export async function nameFields(db: Db, ownerId: string, raw: unknown): Promise<void> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const defs = Object.entries(raw as Record<string, unknown>).slice(0, 50).flatMap(([key, label]) => {
    const r = sanitizeFieldDefinition({ key, label, type: 'text' })
    return r.ok ? [r.def] : []
  })
  if (!defs.length) return
  try {
    const { data, error } = await db.from('crm_field_definitions').select('key').eq('user_id', ownerId)
    if (error) throw error
    const have = new Set((data || []).map(d => d.key as string))
    const max = (await crmPlanFor(ownerId)).max_crm_custom_fields
    let n = have.size
    const rows = defs.filter(d => !have.has(d.key)).flatMap(d => (underLimit(n, max) ? [{ user_id: ownerId, ...d, position: n++ }] : []))
    if (!rows.length) return
    const { error: failed } = await db.from('crm_field_definitions').upsert(rows, { onConflict: 'user_id,key', ignoreDuplicates: true })
    if (failed) throw failed
  } catch (e) {
    console.warn('[import] field names not kept:', (e as Error)?.message) // only the names: the import goes on
  }
}
