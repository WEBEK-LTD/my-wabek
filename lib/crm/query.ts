// CRM contacts list filtering (server-only): the contacts list filter
// (search / tags / status, lib/contacts-query.ts) plus lifecycle, source,
// owner, lead score and one custom-field condition.
import { likeText } from '@/lib/pg-filter'
import { applyContactFilter, type ContactFilter } from '@/lib/contacts-query'
import type { CrmFilter, ViewSort } from './core'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Q = any

export const baseFilter = (f: CrmFilter): ContactFilter => ({ search: f.search, tags: f.tags, status: f.status })

/** Conditions beyond the base contacts filter (also usable as scanContacts' `where`). */
export function applyCrmExtras<T extends Q>(query: T, f: CrmFilter): T {
  let q: Q = query
  if (f.lifecycle.length) q = q.in('lifecycle_stage', f.lifecycle)
  if (f.source.length) q = q.in('source', f.source)
  if (f.owner === 'none') q = q.is('owner_id', null)
  else if (f.owner) q = q.eq('owner_id', f.owner)
  if (f.scoreMin !== null) q = q.gte('lead_score', f.scoreMin)
  if (f.scoreMax !== null) q = q.lte('lead_score', f.scoreMax)
  if (f.field) {
    // Keys are validated by FIELD_KEY_RE ([A-Za-z0-9_.-]).
    const col = `variables->>${f.field.key}`
    const v = f.field.value
    switch (f.field.op) {
      case 'eq': q = f.field.also?.length ? q.in(col, [v, ...f.field.also]) : q.eq(col, v); break
      case 'contains': q = q.ilike(col, `%${likeText(v)}%`); break
      // Text comparison: right for dates (YYYY-MM-DD); the UI offers it for dates only.
      case 'gt': q = q.gt(col, v); break
      case 'lt': q = q.lt(col, v); break
      case 'set': q = q.not(col, 'is', null).neq(col, ''); break
      // "set" leaves empty values out, so they belong here. The key is quoted: it may hold a dot.
      case 'not_set': q = q.or(`variables->>"${f.field.key}".is.null,variables->>"${f.field.key}".eq.""`); break
    }
  }
  // CRM insights & B2B (crm/insights-b2b)
  if (f.rfm?.length) q = q.in('rfm_segment', f.rfm)
  if (f.churnMin !== null && f.churnMin !== undefined) q = q.gte('churn_risk', f.churnMin)
  if (f.company === 'none') q = q.is('company_id', null)
  else if (f.company) q = q.eq('company_id', f.company)
  if (f.branch === 'none') q = q.is('branch_id', null)
  else if (f.branch) q = q.eq('branch_id', f.branch)
  return q as T
}

export function applyCrmFilter<T extends Q>(query: T, ownerId: string, f: CrmFilter): T {
  return applyCrmExtras(applyContactFilter(query, ownerId, baseFilter(f)), f)
}

export function orderCrm<T extends Q>(query: T, sort: ViewSort): T {
  const q: Q = query
  switch (sort) {
    case 'created_asc': return q.order('created_at', { ascending: true }).order('id', { ascending: true })
    case 'name_asc': return q.order('name', { ascending: true, nullsFirst: false }).order('id', { ascending: true })
    case 'score_desc': return q.order('lead_score', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
    case 'updated_desc': return q.order('updated_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
    default: return q.order('created_at', { ascending: false }).order('id', { ascending: false })
  }
}

/** Columns of the CRM list rows. */
export const CRM_LIST_COLUMNS =
  'id, phone, name, email, tags, is_blocked, opted_out, created_at, updated_at, lifecycle_stage, source, lead_score, owner_id, variables'
