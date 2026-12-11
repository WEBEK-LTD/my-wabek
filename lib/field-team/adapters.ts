// Adapters to wave-B areas that are being built in parallel (not on this
// branch yet). Each one has a safe fallback so the field-team features work
// today; the coordinator replaces the bodies when those branches are merged.
//
//   branches     crm/insights-b2b  → kiosk + business card branch pickers
//   companies    crm/insights-b2b  → company pins on the customer map
//   consent      crm/governance    → consent log for kiosk WhatsApp opt-ins
//   assignment   crm/automation    → route a card lead to its rep
//   metrics      crm/reports       → shared metric definitions for challenges
import type { DB } from './server'

export interface BranchRef { id: string; name: string }

/** Branches of the account. Fallback: none (free-text branch label is used). */
export async function listBranches(_db: DB, _ownerId: string): Promise<BranchRef[]> {
  return []
}

export interface CompanyPoint { id: string; name: string; address: string | null; lat: number | null; lng: number | null }

/** Companies with an address, for map pins. Fallback: none (contacts only). */
export async function listCompaniesForMap(_db: DB, _ownerId: string): Promise<CompanyPoint[]> {
  return []
}

/**
 * Record a marketing / WhatsApp consent. Fallback: the kiosk keeps its own
 * proof (kiosk_submissions.consent + consent_text + time), nothing else.
 */
export async function recordConsent(_db: DB, _p: {
  ownerId: string; contactId: string | null; phone: string; channel: 'whatsapp'; source: 'kiosk'; text: string; at: string
}): Promise<void> {
  /* crm/governance consent log — wired at integration */
}

/**
 * A lead that came through a rep's business card: hand it to that rep.
 * Fallback: nothing (attribution to the rep is still recorded through the
 * tracked link, so card leads per rep are counted either way).
 */
export async function assignLeadToRep(_db: DB, _p: { ownerId: string; contactId: string; repId: string; source: 'business_card' }): Promise<void> {
  /* crm/automation assignment — wired at integration */
}

/**
 * Metric samples from crm/reports, when it defines a metric the same way.
 * Fallback: null → challenges compute the metric from the source tables.
 */
export async function reportsMetricSamples(_db: DB, _p: { ownerId: string; metric: string; from: string; to: string; members: string[] }): Promise<{ member: string; value: number }[] | null> {
  return null
}
