// Deals of one customer, as shown on the 360° profile and its timeline.
// A thin view over lib/crm/deals.ts (dealsForContact) plus stage names.
import { dealsForContact } from './deals'
import type { RecordAccess } from '@/lib/governance/scope'
import type { DB } from './server'

export interface DealSummary {
  id: string
  title: string
  pipeline_id: string
  stage_id: string
  /** Pipeline stage name as shown to people. */
  stage: string | null
  status: 'open' | 'won' | 'lost'
  value: number | null
  currency: string | null
  created_at: string
  closed_at: string | null
}

/** Deals linked to a contact the caller may see, newest first. */
export async function contactDeals(db: DB, ownerId: string, contactId: string, access: RecordAccess): Promise<DealSummary[]> {
  const deals = await dealsForContact(ownerId, contactId, access)
  if (!deals.length) return []
  const stageIds = Array.from(new Set(deals.map(d => d.stage_id)))
  const { data: stages } = await db.from('crm_stages').select('id, name').eq('user_id', ownerId).in('id', stageIds)
  const names = new Map((stages || []).map(s => [s.id as string, s.name as string]))
  return deals
    .map(d => ({
      id: d.id, title: d.title, pipeline_id: d.pipeline_id, stage_id: d.stage_id, stage: names.get(d.stage_id) || null, status: d.status,
      value: d.value ?? null, currency: d.currency || null, created_at: d.created_at, closed_at: d.closed_at,
    }))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
}
