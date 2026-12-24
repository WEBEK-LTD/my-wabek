/**
 * Shared filtering / ordering / scanning for the dashboard contacts list,
 * its export, tag facets and bulk actions (server-side only).
 *
 *   filter = { search, tags, status }       — same semantics everywhere
 *   order  = created_at desc, id desc        — stable: CSV imports insert
 *            hundreds of rows with the same created_at, so `id` breaks ties.
 *
 * Large sets are read with keyset pagination on (created_at, id) in chunks of
 * 1000 rows (the PostgREST max-rows default), never with growing offsets.
 */
import { textArray } from './pg-filter'
import { toLatinDigits } from './bot-text'

export type ContactStatus = 'active' | 'blocked' | 'opted_out'
export const CONTACT_STATUSES: readonly ContactStatus[] = ['active', 'blocked', 'opted_out']

export interface ContactFilter {
  search: string
  tags: string[]
  status: ContactStatus | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

const str = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : typeof v === 'string' ? v : '')

/** Tags from "a,b" (query string) or ["a","b"] (JSON body). */
function parseTags(v: unknown): string[] {
  const list = Array.isArray(v) ? v.flatMap(x => (typeof x === 'string' ? x.split(',') : [])) : str(v).split(',')
  return Array.from(new Set(list.map(t => t.trim().slice(0, 100)).filter(Boolean))).slice(0, 50)
}

/** Normalise a filter from req.query or a JSON body ({ search, tags, status }). */
export function parseContactFilter(src: Record<string, unknown> | null | undefined): ContactFilter {
  const s = src || {}
  const status = str(s.status)
  return {
    search: str(s.search).trim().slice(0, 100),
    tags: parseTags(s.tags),
    status: (CONTACT_STATUSES as readonly string[]).includes(status) ? (status as ContactStatus) : null,
  }
}

/**
 * Value for an `ilike` inside a PostgREST or=(…) list, double-quoted so that
 * dots, commas, colons and parentheses (e.g. "a@b.com") are matched literally.
 * Quotes, backslashes and the wildcards % * are dropped.
 */
function likeValue(term: string): string {
  return `"%${term.replace(/["\\%*]/g, '').trim()}%"`
}

/**
 * or=(…) clause for the search box: name / email contain the text; the phone
 * (stored as digits only) contains the digits of the text, so "+966 50-123",
 * "00966 50 123", "050 123" and "٠٥٠ ١٢٣" all find 96650123…. Null when nothing to search.
 */
export function searchClause(search: string): string | null {
  const term = search.replace(/["\\%*]/g, '').trim()
  if (!term) return null
  const parts = [`name.ilike.${likeValue(term)}`, `email.ilike.${likeValue(term)}`]
  // Phone-looking input: digits plus + ( ) - . / spaces. Leading zeros (00
  // international or 0 trunk prefix) are dropped so the substring still hits.
  // Other text cannot match a digits-only phone, so the phone is not searched.
  const latin = toLatinDigits(term)
  const digits = latin.replace(/\D/g, '').replace(/^0+/, '')
  if (/^[\d\s()+\-./\u200e\u200f\u202a-\u202e\u2066-\u2069]+$/.test(latin) && digits) parts.push(`phone.ilike.%${digits}%`)
  return parts.join(',')
}

// The supabase client is created without a Database generic, so builders are
// loosely typed; this is the subset used here.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Q = any

/** Apply user scope + search / tags / status (+ optional ids, keyset cursor). */
export function applyContactFilter<T extends Q>(
  query: T,
  userId: string,
  f: ContactFilter,
  extra: { ids?: string[] | null; after?: Cursor | null } = {},
): T {
  let q: Q = (query as Q).eq('user_id', userId)
  if (f.tags.length) q = q.overlaps('tags', textArray(f.tags))
  if (f.status === 'active') q = q.eq('is_blocked', false).eq('opted_out', false)
  else if (f.status === 'blocked') q = q.eq('is_blocked', true)
  else if (f.status === 'opted_out') q = q.eq('opted_out', true).eq('is_blocked', false)
  if (extra.ids) q = q.in('id', extra.ids)

  // Search and the keyset cursor are both or=(…) lists; combine them into a
  // single logic tree so they are ANDed explicitly.
  const ors: string[] = []
  const s = searchClause(f.search)
  if (s) ors.push(s)
  if (extra.after) ors.push(keysetClause(extra.after))
  if (ors.length === 1) q = q.or(ors[0])
  else if (ors.length > 1) q = q.or(`and(${ors.map(o => `or(${o})`).join(',')})`)
  return q as T
}

/** Stable list order. */
export function orderContacts<T extends Q>(query: T): T {
  return (query as Q).order('created_at', { ascending: false }).order('id', { ascending: false }) as T
}

/* ── Keyset cursor on (created_at desc, id desc) ─────────── */

export interface Cursor { c: string; i: string }

function keysetClause(after: Cursor): string {
  return `created_at.lt."${after.c}",and(created_at.eq."${after.c}",id.lt.${after.i})`
}

const TS_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/

export function encodeCursor(row: { created_at: string; id: string }): string {
  return Buffer.from(`${row.created_at}|${row.id}`, 'utf8').toString('base64url')
}

export function decodeCursor(v: unknown): Cursor | null {
  if (typeof v !== 'string' || !v || v.length > 200) return null
  let raw = ''
  try { raw = Buffer.from(v, 'base64url').toString('utf8') } catch { return null }
  const [c, i] = raw.split('|')
  return c && TS_RE.test(c) && isUuid(i) ? { c, i } : null
}

/**
 * Read matching contacts page by page (keyset, `chunk` rows per request) and
 * hand each page to `onRows`. Stops after `max` rows, when `onRows` returns
 * false, or at `deadline` (Date.now() ms). Returns the cursor to resume from
 * when it stopped early with rows left, or null when it read everything.
 */
export async function scanContacts<R extends { id: string; created_at: string }>(
  db: Q,
  userId: string,
  f: ContactFilter,
  opts: {
    select: string
    onRows: (rows: R[]) => boolean | void
    ids?: string[] | null
    after?: Cursor | null
    /** Extra conditions on each page query. */
    where?: (q: Q) => Q
    max?: number
    chunk?: number
    deadline?: number
  },
): Promise<{ read: number; next: Cursor | null }> {
  const chunk = Math.min(Math.max(opts.chunk || 1000, 1), 1000)
  const max = opts.max ?? Infinity
  let after = opts.after || null
  let read = 0
  for (;;) {
    const size = Math.min(chunk, max - read)
    if (size <= 0) return { read, next: after }
    let q = db.from('contacts').select(opts.select)
    q = applyContactFilter(q, userId, f, { ids: opts.ids, after })
    if (opts.where) q = opts.where(q)
    q = orderContacts(q).limit(size)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    const rows = (data || []) as R[]
    read += rows.length
    if (rows.length) after = { c: rows[rows.length - 1].created_at, i: rows[rows.length - 1].id }
    const keepGoing = opts.onRows(rows) !== false
    if (rows.length < size) return { read, next: null }
    if (!keepGoing || read >= max || (opts.deadline && Date.now() > opts.deadline)) return { read, next: after }
  }
}

/** Run async tasks with at most `limit` in flight; rejects on the first error. */
export async function runLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * A page after the last one (rows were deleted, a filter changed) is an error
 * for PostgREST: the number of rows there are, so that the answer is an empty
 * page with the right total. Null for any other error.
 */
export function totalPastEnd(error: { code?: string; details?: string | null } | null | undefined): number | null {
  if (error?.code !== 'PGRST103') return null
  return Number(/there are only (\d+) rows/.exec(error.details || '')?.[1] || 0)
}
