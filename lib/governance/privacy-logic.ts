// Consent log and data-subject requests (#100) — pure helpers. No server imports.

export const CONSENT_CHANNELS = ['whatsapp', 'sms', 'email', 'web', 'in_person', 'phone_call', 'import', 'api'] as const
export const CONSENT_PURPOSES = ['marketing', 'service', 'transactional', 'profiling', 'all'] as const
export const PRIVACY_LAWS = ['sa_pdpl', 'tr_kvkk', 'eg_pdpl', 'gdpr', 'other'] as const
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number]
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number]
export type PrivacyLaw = (typeof PRIVACY_LAWS)[number]

export interface ConsentRow {
  status: 'granted' | 'withdrawn'
  purpose: ConsentPurpose
  created_at: string
}

/**
 * Current state per purpose from an append-only log: the latest row wins; a
 * withdrawal for "all" withdraws every purpose granted before it.
 */
export function consentState(rows: readonly ConsentRow[]): Partial<Record<ConsentPurpose, { status: 'granted' | 'withdrawn'; at: string }>> {
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
  const out: Partial<Record<ConsentPurpose, { status: 'granted' | 'withdrawn'; at: string }>> = {}
  for (const r of sorted) {
    if (r.purpose === 'all') {
      for (const p of CONSENT_PURPOSES) out[p] = { status: r.status, at: r.created_at }
    } else {
      out[r.purpose] = { status: r.status, at: r.created_at }
    }
  }
  return out
}

/** "+90 532 ••• •• 67" style mask kept after an erase (last 2 digits only). */
export function maskPhone(phone: string | null | undefined): string {
  const d = String(phone || '').replace(/\D/g, '')
  if (d.length < 4) return '••••'
  return `+${d.slice(0, Math.min(3, d.length - 4))}•••••${d.slice(-2)}`
}

/** Typed confirmation for an erase: the last 4 digits of the phone. */
export function eraseConfirmationOk(phone: string | null | undefined, typed: unknown): boolean {
  const d = String(phone || '').replace(/\D/g, '')
  return d.length >= 4 && typeof typed === 'string' && typed.replace(/\D/g, '') === d.slice(-4)
}

/**
 * Contact fields after anonymisation: identifying values cleared, the row kept
 * so reports and order totals still add up. The phone becomes a unique
 * placeholder (contacts.phone is NOT NULL / unique per account).
 */
export function anonymisedContactPatch(contactId: string): Record<string, unknown> {
  return {
    name: null,
    email: null,
    phone: `anon-${contactId.replace(/-/g, '').slice(0, 20)}`,
    tags: [],
    variables: {},
    source_detail: null,
    lead_score_breakdown: null,
    opted_out: true,
  }
}

/** Tables holding a contact's data, with the column that links them (export / erase); `owner` defaults to user_id. */
export const CONTACT_DATA_TABLES: readonly { table: string; column: string; label: string; owner?: string }[] = [
  { table: 'messages', column: 'contact_id', label: 'messages' },
  { table: 'conversation_assignments', column: 'contact_id', label: 'conversations', owner: 'owner_id' },
  { table: 'crm_deals', column: 'contact_id', label: 'deals' },
  { table: 'crm_tasks', column: 'contact_id', label: 'tasks' },
  { table: 'crm_notes', column: 'contact_id', label: 'notes' },
  { table: 'crm_lifecycle_history', column: 'contact_id', label: 'lifecycle_history' },
  { table: 'helpdesk_tickets', column: 'contact_id', label: 'tickets' },
  { table: 'commerce_orders', column: 'contact_id', label: 'orders' },
  { table: 'appointments', column: 'contact_id', label: 'appointments' },
  { table: 'consent_records', column: 'contact_id', label: 'consent' },
]
