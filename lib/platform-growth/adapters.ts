// Adapters to wave-B features that were built on other branches.
//
//   crm/governance (migrations 240–249) — audit log + consent records.
//
// Wired to lib/governance/audit.ts audit(). Governance stores events only
// while the account's plan includes the audit log (allow_audit_log) and never
// throws; the adapters additionally swallow any error so a governance failure
// can never break an install / uninstall / review. Modules are loaded lazily
// so platform-growth code (and its tests) do not pull governance in at import.
//
// Marketplace scope consent is the ACCOUNT's decision to grant an app API
// scopes, not a contact's privacy consent, so it is stored as an audit event
// (entity 'consent', action grant / withdraw) rather than in consent_records
// (the per-contact PDPL / KVKK consent log shown in the privacy center).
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

/** Records a consent decision (governance audit trail, entity 'consent'). */
export async function recordConsent(c: ConsentRecord): Promise<void> {
  try {
    const { audit } = await import('@/lib/governance/audit')
    await audit(null, { userId: c.accountId, actualUserId: c.actorId, email: '' }, c.accountId, {
      action: c.granted ? 'grant' : 'withdraw',
      entity_type: 'consent',
      entity_id: c.subject.id,
      summary: `${c.purpose}: ${c.subject.name || c.subject.type}${c.scopes.length ? ` (${c.scopes.join(', ')})` : ''}`,
      after: { purpose: c.purpose, scopes: c.scopes, subject: c.subject, granted: c.granted },
    })
  } catch (e) {
    console.warn('[platform-growth] governance consent failed:', (e as Error)?.message)
  }
}

/**
 * Writes an audit-log entry (governance audit). Governance events belong to an
 * account, so platform-admin actions without one (accountId null, e.g.
 * marketplace review decisions) are not stored there.
 */
export async function recordAudit(a: AuditRecord): Promise<void> {
  if (!a.accountId) return
  try {
    const { audit } = await import('@/lib/governance/audit')
    await audit(null, a.actorId ? { userId: a.accountId, actualUserId: a.actorId, email: '' } : null, a.accountId, {
      action: a.action,
      entity_type: a.resource,
      entity_id: a.resourceId ?? null,
      after: a.details ?? null,
    })
  } catch (e) {
    console.warn('[platform-growth] governance audit failed:', (e as Error)?.message)
  }
}
