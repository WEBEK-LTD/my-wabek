// Adapters to wave-B features that are being built on other branches.
//
//   crm/governance (migrations 240–249) — audit log + consent records.
//
// Until that branch is merged these are no-ops that only log at debug level,
// so platform-growth code can already call them at the right places
// (marketplace scope consent on install, uninstall, admin review decisions).
// The coordinator wires them to the governance API during integration: replace
// the bodies below, keep the signatures.

export interface ConsentRecord {
  /** Account owner the consent belongs to. */
  accountId: string
  /** The person who clicked (owner or team member). */
  actorId: string
  /** e.g. 'marketplace_install' */
  purpose: string
  /** What was consented to, e.g. the API scopes granted to an app. */
  scopes: string[]
  subject: { type: string; id: string; name?: string }
  granted: boolean
}

export interface AuditRecord {
  accountId: string | null
  actorId: string | null
  action: string
  resource: string
  resourceId?: string | null
  details?: Record<string, unknown>
}

/** Records a consent decision (governance consent log). No-op until crm/governance lands. */
export async function recordConsent(_c: ConsentRecord): Promise<void> {
  // wired by the coordinator to crm/governance
}

/** Writes an audit-log entry (governance audit). No-op until crm/governance lands. */
export async function recordAudit(_a: AuditRecord): Promise<void> {
  // wired by the coordinator to crm/governance
}
