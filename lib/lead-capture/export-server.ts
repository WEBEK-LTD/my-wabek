// Loads what the lead-submissions CSV needs (crm/gaps #6). Server-only.
import { check, type DB } from './server'
import { EXPORT_MAX_ROWS, type ExportFilter, type ExportForm, type ExportSubmission } from './export'
import { applyContactAccess, innerContact, type RecordAccess } from '@/lib/governance/scope'

/** Forms of the account (selected ones, or all) + their submissions in range, newest first. */
export async function loadExport(db: DB, userId: string, f: ExportFilter, access: RecordAccess): Promise<{ forms: ExportForm[]; rows: ExportSubmission[]; truncated: boolean } | { missing: string[] }> {
  let fq = db.from('lead_forms').select('id, name, fields').eq('user_id', userId).order('created_at')
  if (f.formIds.length) fq = fq.in('id', f.formIds)
  const forms = (check(await fq.limit(200)) || []) as ExportForm[]
  if (f.formIds.length) {
    const found = new Set(forms.map(x => x.id))
    const missing = f.formIds.filter(id => !found.has(id))
    if (missing.length) return { missing }
  }
  if (!forms.length) return { forms, rows: [], truncated: false }
  const rows: ExportSubmission[] = []
  let before: string | null = null
  while (rows.length < EXPORT_MAX_ROWS) {
    let q = applyContactAccess(db.from('lead_form_submissions')
      .select(innerContact('form_id, created_at, data, utm, page_url, referrer, consent, welcome_status, contact_id, deal_id, contacts(name, phone, email)', access))
      .eq('user_id', userId).in('form_id', forms.map(x => x.id)), access)
    if (f.fromIso) q = q.gte('created_at', f.fromIso)
    if (f.toIso) q = q.lte('created_at', f.toIso)
    if (before) q = q.lt('created_at', before)
    const page = (check(await q.order('created_at', { ascending: false }).limit(1000)) || []) as unknown as ExportSubmission[]
    rows.push(...page)
    if (page.length < 1000) return { forms, rows, truncated: false }
    before = page[page.length - 1].created_at
  }
  return { forms, rows: rows.slice(0, EXPORT_MAX_ROWS), truncated: true }
}
