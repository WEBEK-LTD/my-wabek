// Campaign audience → contacts with a WhatsApp number (blocked / opted-out excluded).
import { applyCampaignFilter } from '@/lib/segments'
import { resolveContactFilter } from '@/lib/campaign-templates'
import { isHiddenNumber } from '@/lib/channels/types'
import { applyAudienceLimit, FULL_ACCESS } from '@/lib/governance/scope'
import { chunks } from '@/lib/contacts-query'
import { selectAll } from '@/lib/reports/server'
import { VvError, type DB } from '../server'
import type { AudienceInput } from './input'
import type { Target } from './jobs'

export const MAX_AUDIENCE = 20000

interface Row { id: string; name: string | null; phone: string | null; created_at: string }

export async function resolveAudience(db: DB, userId: string, a: AudienceInput): Promise<Target[]> {
  // A query answers at most 1,000 rows, and an address holds only so many ids.
  const read = (narrow: (q: any) => any) => // eslint-disable-line @typescript-eslint/no-explicit-any
    selectAll<Row>(applyAudienceLimit(narrow(db.from('contacts').select('id, name, phone, created_at').eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false)), a.limit)
      .order('created_at', { ascending: true }).order('id'), MAX_AUDIENCE)
  let rows: Row[] = []
  if (a.contact_ids?.length) {
    for (const ids of chunks(a.contact_ids, 200)) rows.push(...await read(q => q.in('id', ids)))
    rows.sort((x, y) => x.created_at.localeCompare(y.created_at))
  } else {
    const f = await resolveContactFilter(db, userId, { tags: a.tags, tag_operator: a.tag_operator, segment_id: a.segment_id, all: a.all }, undefined, FULL_ACCESS)
    if ('error' in f) throw new VvError(400, 'invalid_field', f.error, { field: 'audience' })
    rows = await read(q => applyCampaignFilter(q, f.filter))
  }
  return rows
    .filter(c => (c.phone || '').replace(/[^0-9]/g, '').length >= 7 && !isHiddenNumber(c.phone))
    .map(c => ({ contact_id: c.id, phone: c.phone, name: c.name }))
}

/** Customers who had no video of this template yet come first: a quota smaller than the audience reaches the others next time. */
export async function newOnesFirst(db: DB, userId: string, templateId: string, targets: Target[]): Promise<Target[]> {
  const had = new Set((await selectAll<{ contact_id: string }>(db.from('ai_videos').select('contact_id').eq('user_id', userId).eq('template_id', templateId)
    .in('status', ['queued', 'rendering', 'ready', 'sending', 'sent']).not('contact_id', 'is', null).order('id'), 100_000)).map(v => v.contact_id))
  const old = (x: Target) => !!x.contact_id && had.has(x.contact_id)
  return had.size ? [...targets.filter(x => !old(x)), ...targets.filter(old)] : targets
}
