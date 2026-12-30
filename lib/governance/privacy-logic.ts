// Consent log and data-subject requests (#100) — pure helpers. No server imports.
import { isPlaceholderPhone } from '../channels/types'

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

/** A message id for log lines: WhatsApp's ids hold the phone number in encoded form, the end alone still finds the message. */
export const logId = (id: unknown): string => { const s = String(id ?? 'none'); return s.length > 12 ? `…${s.slice(-12)}` : s }

/** A name as people type it: no matter the case, accents, vowel marks, emoji or spaces. */
const nameKey = (v: unknown): string =>
  String(v ?? '').normalize('NFKD').toLowerCase().replace(/[\p{M}\p{Cf}]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** What confirms an erase: the last 4 digits of the phone; without a phone the name; without both the word DELETE. */
export function eraseConfirmation(phone: string | null | undefined, name?: string | null): { kind: 'phone' | 'name' | 'word'; value: string } {
  const digits = isPlaceholderPhone(phone) ? '' : String(phone || '').replace(/\D/g, '')
  if (digits.length >= 4) return { kind: 'phone', value: digits.slice(-4) }
  return nameKey(name) ? { kind: 'name', value: String(name).trim() } : { kind: 'word', value: 'DELETE' }
}

export function eraseConfirmationOk(phone: string | null | undefined, typed: unknown, name?: string | null): boolean {
  if (typeof typed !== 'string') return false
  const c = eraseConfirmation(phone, name)
  return c.kind === 'phone' ? typed.replace(/\D/g, '') === c.value : nameKey(typed) === nameKey(c.value)
}

/**
 * Stands in for a phone that was removed: unique, and letters only, because
 * every send strips the rest and leftover digits could be a real number.
 */
export const anonPhone = (id: string): string =>
  `anon-${id.replace(/-/g, '').slice(0, 20).replace(/\d/g, d => 'ghijklmnop'[Number(d)])}`

/**
 * Contact fields after anonymisation: identifying values cleared, the row kept
 * so reports and order totals still add up.
 */
export function anonymisedContactPatch(contactId: string): Record<string, unknown> {
  return {
    name: null,
    email: null,
    phone: anonPhone(contactId),
    wa_user_id: null,
    tags: [],
    variables: {},
    notes: null,
    company_id: null,
    company_role: null,
    source_detail: null,
    lead_score_breakdown: null,
    opted_out: true,
  }
}

/** What an erase did to one kind of data (`data_<key>` is its text). Cleaned = the record stays without personal data. */
export interface EraseArea { key: string; deleted: number; cleaned: number; failed?: true }
