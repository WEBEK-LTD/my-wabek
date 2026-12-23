// Contact segment rules — one implementation for the segment preview/count
// endpoints and for campaigns that target a segment.
import { toLatinDigits } from './bot-text'
import { likeText, orValue, textArray } from './pg-filter'
import { supabaseAdmin } from './supabase'
import { applyAccess, applyAudienceLimit, type AudienceLimit, type RecordAccess } from './governance/scope'

export interface SegmentCondition { field: string; operator: string; value: string }

export const SEGMENT_FIELDS = ['tags', 'name', 'phone', 'opted_out', 'is_blocked', 'rfm_segment', 'churn_risk'] as const

// CRM insights (lib/insights, migration 233): RFM segment and churn risk are
// copied onto contacts, so a segment / campaign audience can use them.
const RFM_VALUES = new Set(['champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention',
  'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost'])
const churnMin = (v: string): number | null => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null }

/** Validate raw conditions from a request body. Null = invalid. */
export function cleanSegmentConditions(raw: unknown): SegmentCondition[] | null {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 20) return null
  const out: SegmentCondition[] = []
  for (const c of raw) {
    if (!c || typeof c !== 'object' || !(SEGMENT_FIELDS as readonly string[]).includes((c as any).field)) return null
    out.push({
      field: String((c as any).field),
      operator: String((c as any).operator || '').slice(0, 20),
      value: String((c as any).value ?? '').slice(0, 100),
    })
  }
  return out
}

/** Pattern for numbers that start with these digits, also when they are stored as "+20 100 …"; null without a digit. */
function phoneStart(v: string): string | null {
  const digits = toLatinDigits(v).replace(/\D/g, '')
  return digits ? `^[^0-9A-Za-z]*${digits.split('').join('[^0-9A-Za-z]*')}` : null
}

/** PostgREST `or=` fragment for one condition, or null when it has no usable value. */
function orFragment(c: SegmentCondition): string | null {
  const v = String(c.value ?? '').trim().slice(0, 100)
  if (c.field === 'tags' && c.operator === 'contains' && v) return `tags.cs.${orValue(textArray([v]))}`
  if (c.field === 'name' && c.operator === 'contains' && v) return `name.ilike.${orValue(`%${likeText(v)}%`)}`
  if (c.field === 'phone' && c.operator === 'starts_with') {
    const re = phoneStart(v)
    return re ? `phone.match.${orValue(re)}` : null
  }
  if (c.field === 'opted_out') return `opted_out.eq.${c.value === 'true'}`
  if (c.field === 'is_blocked') return `is_blocked.eq.${c.value === 'true'}`
  if (c.field === 'rfm_segment' && RFM_VALUES.has(c.value)) return `rfm_segment.eq.${c.value}`
  if (c.field === 'churn_risk' && churnMin(c.value) !== null) return `churn_risk.gte.${churnMin(c.value)}`
  return null
}

/**
 * Apply segment conditions to a Supabase query on `contacts`.
 * `operator` 'AND' (default) requires every condition, 'OR' any of them.
 * No conditions: everybody. A rule without a usable value matches nobody,
 * it never widens the audience.
 */
export function applySegmentConditions<Q>(query: Q, conditions: SegmentCondition[], operator: string = 'AND'): Q {
  const q: any = query
  if (!Array.isArray(conditions) || !conditions.length) return q
  const parts = conditions.map(orFragment)
  const nobody = () => q.is('id', null)
  if (operator === 'OR') {
    const usable = parts.filter(Boolean)
    return usable.length ? q.or(usable.join(',')) : nobody()
  }
  if (parts.some(p => !p)) return nobody()
  let out = q
  conditions.forEach(c => {
    const v = String(c.value ?? '').trim().slice(0, 100)
    if (c.field === 'tags') out = out.contains('tags', textArray([v]))
    else if (c.field === 'name') out = out.ilike('name', `%${likeText(v)}%`)
    else if (c.field === 'phone') out = out.filter('phone', 'match', phoneStart(v))
    else if (c.field === 'rfm_segment') out = out.eq('rfm_segment', c.value)
    else if (c.field === 'churn_risk') out = out.gte('churn_risk', churnMin(c.value))
    else out = out.eq(c.field, c.value === 'true')
  })
  return out
}

/**
 * Campaign audience filter stored in campaigns.contact_filter:
 *   { all: true } | { tags: [...], tag_operator? } | { segment_id, conditions, operator }, + limit?
 * tag_operator: 'any' (default — has at least one of the tags) or 'all'.
 * The segment's rules are copied in at creation so editing or deleting the
 * segment later does not silently change who a scheduled campaign targets.
 */
export interface CampaignContactFilter {
  all?: boolean
  tags?: string[]
  tag_operator?: 'any' | 'all'
  segment_id?: string
  conditions?: SegmentCondition[]
  operator?: 'AND' | 'OR'
  limit?: AudienceLimit
}

/** Every rule narrows the audience (a rule without a usable value would be ignored and reach more people). */
export function segmentRulesUsable(conditions: unknown): conditions is SegmentCondition[] {
  return Array.isArray(conditions) && conditions.length > 0 && conditions.every(c => orFragment(c) !== null)
}

/**
 * Whether a stored filter names an audience: everybody on purpose (`all: true`),
 * at least one tag, or a segment with usable rules. applyCampaignFilter() adds
 * no condition for anything else, so such a filter must never be sent to.
 */
export function hasCampaignAudience(f: CampaignContactFilter | null | undefined): boolean {
  if (!f || typeof f !== 'object') return false
  if (f.segment_id || f.conditions) return segmentRulesUsable(f.conditions)
  if (Array.isArray(f.tags) && f.tags.length) return f.tags.some(t => String(t || '').trim() !== '')
  return f.all === true
}

function applyAudience(query: any, filter: CampaignContactFilter | null | undefined): any {
  let q = query
  const f = filter || {}
  if (Array.isArray(f.tags) && f.tags.length) q = f.tag_operator === 'all' ? q.contains('tags', textArray(f.tags)) : q.overlaps('tags', textArray(f.tags))
  if (Array.isArray(f.conditions) && f.conditions.length) q = applySegmentConditions(q, f.conditions, f.operator || 'AND')
  return applyAudienceLimit(q, f.limit)
}

/**
 * The audience without contacts that have no phone number: customers of another
 * channel ("x-ig-…"), anonymised ones ("anon-…"), and those whose number
 * WhatsApp hides ("…@lid"), who can only be answered.
 */
export function applyCampaignFilter<Q>(query: Q, filter: CampaignContactFilter | null | undefined): Q {
  return applyAudience(query, filter).not('phone', 'like', '%@%').not('phone', 'like', 'x-%').not('phone', 'like', 'anon-%').neq('phone', '')
}

/**
 * Exact number of recipients a campaign with this filter would target — the
 * same query the sender runs (blocked and opted-out contacts excluded).
 */
export async function countCampaignAudience(userId: string, filter: CampaignContactFilter): Promise<number> {
  const query = applyCampaignFilter(
    supabaseAdmin().from('contacts').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false),
    filter)
  const { count, error } = await query
  if (error) throw new Error(error.message)
  return count || 0
}

/** Contacts of this audience that a campaign leaves out because WhatsApp hides their number. */
export async function countHiddenNumbers(userId: string, filter: CampaignContactFilter): Promise<number> {
  const { count, error } = await applyAudience(
    supabaseAdmin().from('contacts').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false).like('phone', '%@lid'),
    filter)
  if (error) throw new Error(error.message)
  return count || 0
}

export async function countSegmentContacts(userId: string, conditions: SegmentCondition[], operator: string): Promise<number> {
  const query = applySegmentConditions(
    supabaseAdmin().from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    conditions, operator)
  const { count, error } = await query
  if (error) throw new Error(error.message)
  return count || 0
}

/**
 * Live counts for a list of segments (contacts change after a segment is
 * saved), of the customers the person may see. The stored contact_count is
 * only kept when counting fails.
 */
export async function countSegments(userId: string, rows: Record<string, any>[], access: RecordAccess): Promise<void> {
  await Promise.all(rows.slice(0, 100).map(async seg => {
    const conditions = cleanSegmentConditions(Array.isArray(seg.conditions) ? seg.conditions : [])
    if (!conditions) return
    const { count, error } = await applySegmentConditions(
      applyAccess(supabaseAdmin().from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId), access, 'contact'),
      conditions, seg.operator === 'OR' ? 'OR' : 'AND')
    if (error || typeof count !== 'number') return
    seg.contact_count = count
    seg.counted_at = new Date().toISOString()
  }))
}
