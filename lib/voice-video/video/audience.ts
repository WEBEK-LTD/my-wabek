// Campaign audience → contacts with a WhatsApp number (blocked / opted-out excluded).
import { applyCampaignFilter } from '@/lib/segments'
import { resolveContactFilter } from '@/lib/campaign-templates'
import { isHiddenNumber } from '@/lib/channels/types'
import { applyAudienceLimit, FULL_ACCESS } from '@/lib/governance/scope'
import { VvError, type DB } from '../server'
import type { AudienceInput } from './input'
import type { Target } from './jobs'

export const MAX_AUDIENCE = 5000

export async function resolveAudience(db: DB, userId: string, a: AudienceInput): Promise<Target[]> {
  let q = db.from('contacts').select('id, name, phone').eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false)
  if (a.contact_ids?.length) {
    q = q.in('id', a.contact_ids)
  } else {
    const f = await resolveContactFilter(db, userId, { tags: a.tags, tag_operator: a.tag_operator, segment_id: a.segment_id, all: a.all }, undefined, FULL_ACCESS)
    if ('error' in f) throw new VvError(400, 'invalid_field', f.error, { field: 'audience' })
    q = applyCampaignFilter(q, f.filter)
  }
  const { data, error } = await applyAudienceLimit(q, a.limit).order('created_at', { ascending: true }).limit(MAX_AUDIENCE)
  if (error) throw new Error(error.message)
  return ((data || []) as { id: string; name: string | null; phone: string | null }[])
    .filter(c => (c.phone || '').replace(/[^0-9]/g, '').length >= 7 && !isHiddenNumber(c.phone))
    .map(c => ({ contact_id: c.id, phone: c.phone, name: c.name }))
}
