// Deals as seen from contacts, tasks and notes.
//
// Deals and pipelines are built separately (lib/crm/deals.ts, migrations
// 100–109). Until that module is merged this adapter returns no deals, so
// the contact timeline, the profile and the mobile app already handle
// deals and simply show none. At integration, implement the two functions
// below with lib/crm/deals.ts (same return shapes) — nothing else changes.
import type { DB } from './server'

export interface DealSummary {
  id: string
  title: string
  /** Pipeline stage name as shown to people. */
  stage: string | null
  status: 'open' | 'won' | 'lost'
  value: number | null
  currency: string | null
  created_at: string
  closed_at: string | null
}

/** Deals linked to a contact, newest first. */
export async function contactDeals(_db: DB, _ownerId: string, _contactId: string): Promise<DealSummary[]> {
  return []
}

/** Deal titles by id (for tasks / notes that reference a deal). */
export async function dealTitles(_db: DB, _ownerId: string, _ids: string[]): Promise<Record<string, string>> {
  return {}
}
