// Customer portal — adapters to features built in parallel (wave B), wired
// at integration:
//   - consent: the contact's opted_out flag via lib/opt-out.ts (the same path
//     as the STOP keyword and the dashboard). onSubscriptionChanged() also
//     writes the governance consent-log entry (lib/governance/consent.ts
//     recordConsentChange), so no second entry is written here.
//   - audit:   portal actions are kept in portal_activity (migration 270) and
//     forwarded to the governance audit log (lib/governance/audit.ts audit(),
//     stored only while the plan includes the audit log).
import { onSubscriptionChanged } from '@/lib/opt-out'
import { supabaseAdmin } from '@/lib/supabase'

export interface ConsentChange {
  userId: string
  contactId: string
  phone: string
  /** true = the customer agrees to marketing messages. */
  marketing: boolean
  source: 'portal'
}

/** Record a marketing-consent change made by the customer in the portal. */
export async function recordConsent(c: ConsentChange): Promise<void> {
  const { error } = await supabaseAdmin().from('contacts').update({ opted_out: !c.marketing })
    .eq('user_id', c.userId).eq('id', c.contactId)
  if (error) throw error
  await onSubscriptionChanged({ userId: c.userId, phone: c.phone, contactId: c.contactId, optedOut: !c.marketing, source: c.source })
}

/** Audit hook for portal actions: governance audit log (best effort, never throws). */
export async function auditPortalAction(e: { userId: string; contactId: string | null; kind: string; meta?: Record<string, unknown> }): Promise<void> {
  try {
    const { audit } = await import('@/lib/governance/audit')
    await audit(null, null, e.userId, {
      action: e.kind, entity_type: 'portal', entity_id: e.contactId, summary: `Customer portal: ${e.kind}`,
      after: e.meta && Object.keys(e.meta).length ? e.meta : null,
    })
  } catch (err) {
    console.warn('[portal] governance audit failed:', (err as Error)?.message)
  }
}
