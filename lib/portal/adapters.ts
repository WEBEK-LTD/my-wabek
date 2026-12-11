// Customer portal — adapters to features built in parallel (wave B).
// Each has a working fallback today; the coordinator wires the real modules
// during integration:
//   - consent: crm/governance (audit + consent records, 240–249). Until it
//     lands, marketing consent is the contact's opted_out flag via
//     lib/opt-out.ts (the same path as the STOP keyword and the dashboard).
//   - audit:   crm/governance audit log. Until it lands, portal actions are
//     kept in portal_activity (migration 270) only.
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
  // governance adapter (no-op until crm/governance lands): consent ledger entry.
  const { error } = await supabaseAdmin().from('contacts').update({ opted_out: !c.marketing })
    .eq('user_id', c.userId).eq('id', c.contactId)
  if (error) throw error
  await onSubscriptionChanged({ userId: c.userId, phone: c.phone, contactId: c.contactId, optedOut: !c.marketing, source: 'api' })
}

/** Audit hook for portal actions (no-op until crm/governance lands). */
export async function auditPortalAction(_e: { userId: string; contactId: string | null; kind: string; meta?: Record<string, unknown> }): Promise<void> {
  // Intentionally empty: portal_activity already records the action.
}
