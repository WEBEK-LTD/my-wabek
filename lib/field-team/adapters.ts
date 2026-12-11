// Adapters to wave-B areas that were built in parallel, wired at integration.
// Each one keeps its safe fallback (plan without the feature, or an error).
//
//   branches     lib/crm-branches/server.ts listBranches (plan allow_branches)  → kiosk + business card branch pickers
//   companies    crm_companies (lib/crm-companies, plan allow_companies)       → company pins on the customer map
//   consent      lib/governance/consent.ts recordConsent                         → consent log for kiosk WhatsApp opt-ins
//   assignment   not wired: crm/automation has no "assign to this member" entry (it only picks assignees)
//   metrics      not wired: crm/reports has no per-member metric sample export matching challenge metrics
import type { DB } from './server'

export interface BranchRef { id: string; name: string }

/** Branches of the account. Fallback: none (free-text branch label is used). */
export async function listBranches(db: DB, ownerId: string): Promise<BranchRef[]> {
  try {
    const { hasIbFeature } = await import('@/lib/insights/plan')
    if (!(await hasIbFeature(ownerId, 'allow_branches'))) return []
    const { listBranches: crmBranches } = await import('@/lib/crm-branches/server')
    const rows = (await crmBranches(db, ownerId, null)) as Array<{ id: string; name: string; is_active?: boolean | null }>
    return rows.filter(b => b.is_active !== false).map(b => ({ id: b.id, name: b.name }))
  } catch (e) {
    console.warn('[field-team] branches unavailable:', (e as Error)?.message)
    return []
  }
}

export interface CompanyPoint { id: string; name: string; address: string | null; lat: number | null; lng: number | null }

/**
 * Companies with an address, for map pins. Fallback: none (contacts only).
 * crm_companies stores no coordinates, so lat / lng are null (nothing is
 * geocoded here: that would spend the account's geocoding quota).
 */
export async function listCompaniesForMap(db: DB, ownerId: string): Promise<CompanyPoint[]> {
  try {
    const { hasIbFeature } = await import('@/lib/insights/plan')
    if (!(await hasIbFeature(ownerId, 'allow_companies'))) return []
    const { data, error } = await db.from('crm_companies').select('id, name, address').eq('user_id', ownerId).order('name').limit(1000)
    if (error) throw error
    const out: CompanyPoint[] = []
    for (const c of (data || []) as Array<{ id: string; name: string; address: Record<string, unknown> | null }>) {
      const a = c.address || {}
      const address = ['line', 'city', 'region', 'postal_code', 'country'].map(k => (typeof a[k] === 'string' ? (a[k] as string).trim() : '')).filter(Boolean).join(', ')
      if (address) out.push({ id: c.id, name: c.name, address, lat: null, lng: null })
    }
    return out
  } catch (e) {
    console.warn('[field-team] companies unavailable:', (e as Error)?.message)
    return []
  }
}

/**
 * Record a marketing / WhatsApp consent. Fallback: the kiosk keeps its own
 * proof (kiosk_submissions.consent + consent_text + time), nothing else.
 */
export async function recordConsent(_db: DB, p: {
  ownerId: string; contactId: string | null; phone: string; channel: 'whatsapp'; source: 'kiosk'; text: string; at: string
}): Promise<void> {
  // Governance consent log (stored only while the plan includes the privacy center; never throws).
  try {
    const { recordConsent: logConsent } = await import('@/lib/governance/consent')
    await logConsent({
      ownerId: p.ownerId, contactId: p.contactId, phone: p.phone, status: 'granted', channel: p.channel, purpose: 'marketing',
      source: 'Kiosk', textShown: p.text, evidence: { source: p.source, at: p.at },
    })
  } catch (e) {
    console.warn('[field-team] governance consent failed:', (e as Error)?.message)
  }
}

/**
 * A lead that came through a rep's business card: hand it to that rep.
 * Fallback: nothing (attribution to the rep is still recorded through the
 * tracked link, so card leads per rep are counted either way).
 */
export async function assignLeadToRep(_db: DB, _p: { ownerId: string; contactId: string; repId: string; source: 'business_card' }): Promise<void> {
  /* not wired: lib/crm-automation exports no "assign this contact to this member" entry (chooseMember only picks one); nothing calls this yet */
}

/**
 * Metric samples from crm/reports, when it defines a metric the same way.
 * Fallback: null → challenges compute the metric from the source tables.
 */
export async function reportsMetricSamples(_db: DB, _p: { ownerId: string; metric: string; from: string; to: string; members: string[] }): Promise<{ member: string; value: number }[] | null> {
  return null
}
